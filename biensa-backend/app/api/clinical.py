from datetime import datetime, timedelta, timezone
from fastapi import APIRouter, HTTPException, Query, Request
from ..ingest import protocol as P
from ..redact import patient_measurement
from .deps import Any_, Promotor, assert_subject_access, audit

router = APIRouter(prefix="/subjects/{code}", tags=["clinical"])
INVALID_MASK = P.F_LEAD_OFF | P.F_WARMUP | P.F_ADC_GAP        # tramos en que el ECG no es fiable (14)


def _m(r) -> dict:
    return {"b": r["boot_id"], "s": r["seq"], "ts": r["ts"], "ts_valid": r["ts_valid"], "device": r["device_id"], "via": r["via"],
            "hr_ecg_bpm": r["hr_ecg_x10"] / 10 if r["hr_ecg_x10"] else None, "hr_ppg_bpm": r["hr_ppg_x10"] / 10 if r["hr_ppg_x10"] else None,
            "rr_ms": r["rr_ms"] or None, "rr_cv": r["rr_cv_x1000"] / 1000, "emg_rms": r["emg_rms"], "quality": r["quality"],
            "flags": P.decode_flags(r["flags"])}


def _view(c, r) -> dict:
    """Promotor: registro completo. Paciente: solo lo que puede ver (redacción en el servidor)."""
    return _m(r) if c.role == "promotor" else patient_measurement(_m(r))


@router.get("/measurements")
async def measurements(code: str, request: Request, c: Any_, frm: datetime | None = Query(None, alias="from"),
                       to: datetime | None = None, limit: int = Query(500, ge=1, le=5000)):
    await assert_subject_access(request, c, code)
    to = to or datetime.now(timezone.utc)
    frm = frm or to - timedelta(hours=1)
    if to - frm > timedelta(days=7):
        raise HTTPException(422, "ventana máxima: 7 días")
    rows = await request.app.state.pools.api.fetch(
        "SELECT * FROM clinical.measurement WHERE subject_code=$1 AND ts >= $2 AND ts < $3 ORDER BY ts LIMIT $4", code, frm, to, limit)
    if c.role == "promotor":
        await audit(request.app.state.pools.api, c, "measurements_read", request, code)
    return {"subject_code": code, "count": len(rows), "items": [_view(c, r) for r in rows]}


@router.get("/latest")
async def latest(code: str, request: Request, c: Any_):
    await assert_subject_access(request, c, code)
    r = await request.app.state.pools.api.fetchrow("SELECT * FROM clinical.measurement WHERE subject_code=$1 ORDER BY ts DESC LIMIT 1", code)
    return _view(c, r) if r else None


@router.get("/alerts")
async def alerts(code: str, request: Request, c: Any_, limit: int = Query(100, ge=1, le=500), include_historical: bool = True):
    await assert_subject_access(request, c, code)
    db = request.app.state.pools.api
    if c.role == "paciente":
        # Aviso neutro: solo existe/no existe y cuándo. Activo = sin atender por un promotor en las últimas 24 h. Nunca tipo ni cifras.
        rows = await db.fetch("SELECT id, ts FROM clinical.alert WHERE subject_code=$1 AND ack_at IS NULL AND ts >= now() - interval '24 hours' "
                              "ORDER BY ts DESC LIMIT 20", code)
        return [{"id": r["id"], "ts": r["ts"]} for r in rows]
    rows = await db.fetch("SELECT * FROM clinical.alert WHERE subject_code=$1 AND ($2 OR NOT is_historical) ORDER BY ts DESC LIMIT $3", code, include_historical, limit)
    return [{"id": r["id"], "ts": r["ts"], "ts_valid": r["ts_valid"], "ev": r["ev"], "types": [n for b, n in P.FLAG_NAMES.items() if r["alert_mask"] & b],
             "hr_bpm": r["hr_x10"] / 10 if r["hr_x10"] else None, "historical": r["is_historical"], "acknowledged": r["ack_at"] is not None,
             "disclaimer": "bandera de tamizaje preventivo, no diagnóstico"} for r in rows]


@router.get("/device")
async def device_state(code: str, request: Request, c: Any_):
    """Estado del equipo asignado. El paciente solo ve conectado/sin conexión (sin identificador, RSSI ni cola)."""
    await assert_subject_access(request, c, code)
    r = await request.app.state.pools.api.fetchrow(
        "SELECT a.device_id, s.st, s.last_seen_at FROM device.assignment a LEFT JOIN device.status s ON s.device_id = a.device_id "
        "WHERE a.subject_code=$1 AND a.released_at IS NULL", code)
    if not r:
        return {"assigned": False}
    out = {"assigned": True, "st": r["st"], "last_seen_at": r["last_seen_at"]}
    if c.role == "promotor":
        out["device_id"] = r["device_id"]
    return out


_DAY_START = "(date_trunc('day', now() AT TIME ZONE $2) - make_interval(days => $3::int - 1)) AT TIME ZONE $2"


@router.get("/history")
async def history(code: str, request: Request, c: Any_, days: int = Query(14, ge=1, le=60)):
    """Resumen por día (zona horaria local de la brigada). Paciente: minutos medidos, promedio y si hubo aviso. Promotor: además mín/máx y nº de avisos."""
    await assert_subject_access(request, c, code)
    db, tz = request.app.state.pools.api, request.app.state.settings.local_tz
    valid = f"m.hr_ecg_x10 > 0 AND (m.flags & {INVALID_MASK}) = 0"
    rows = await db.fetch(
        f"""SELECT (m.ts AT TIME ZONE $2)::date AS day, count(DISTINCT date_trunc('minute', m.ts)) AS minutes,
                   avg(m.hr_ecg_x10) FILTER (WHERE {valid}) / 10.0 AS hr_avg,
                   min(m.hr_ecg_x10) FILTER (WHERE {valid}) AS lo, max(m.hr_ecg_x10) FILTER (WHERE {valid}) AS hi
            FROM clinical.measurement m WHERE m.subject_code = $1 AND m.ts >= {_DAY_START}
            GROUP BY 1 ORDER BY 1 DESC""", code, tz, days)
    notices = {r["day"]: r["n"] for r in await db.fetch(
        f"""SELECT (a.ts AT TIME ZONE $2)::date AS day, count(*) FILTER (WHERE a.ev = 1) AS n
            FROM clinical.alert a WHERE a.subject_code = $1 AND a.ts >= {_DAY_START} GROUP BY 1""", code, tz, days)}
    out = []
    for r in rows:
        n = notices.get(r["day"], 0)
        item = {"day": r["day"].isoformat(), "minutes": r["minutes"], "hr_avg": round(float(r["hr_avg"]), 1) if r["hr_avg"] is not None else None, "notice": n > 0}
        if c.role == "promotor":
            item.update({"hr_min": r["lo"] / 10 if r["lo"] else None, "hr_max": r["hi"] / 10 if r["hi"] else None, "notices": n})
        out.append(item)
    return {"subject_code": code, "tz": tz, "days": out}


ack_router = APIRouter(tags=["clinical"])


@ack_router.post("/alerts/{alert_id}/ack", status_code=204)
async def ack_alert(alert_id: int, request: Request, c: Promotor):
    db = request.app.state.pools.api
    code = await db.fetchval("SELECT subject_code FROM clinical.alert WHERE id=$1", alert_id)
    if not code:
        raise HTTPException(404, "alerta no encontrada")
    await assert_subject_access(request, c, code)
    await db.execute("UPDATE clinical.alert SET ack_by=$2, ack_at=now() WHERE id=$1 AND ack_at IS NULL", alert_id, c.user_id)
    await audit(db, c, "alert_ack", request, code, {"alert_id": alert_id})
