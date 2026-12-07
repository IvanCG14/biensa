import json
from fastapi import APIRouter, Query, Request
from pydantic import BaseModel, Field
from ..ingest import protocol as P
from .deps import Promotor, audit

router = APIRouter(tags=["alerts"])


def _row(r) -> dict:
    return {"id": r["id"], "subject_code": r["subject_code"], "device_id": r["device_id"], "ts": r["ts"], "ts_valid": r["ts_valid"], "ev": r["ev"],
            "types": [n for b, n in P.FLAG_NAMES.items() if r["alert_mask"] & b], "hr_bpm": r["hr_x10"] / 10 if r["hr_x10"] else None,
            "historical": r["is_historical"], "source": r["source"], "acknowledged": r["ack_at"] is not None, "ack_at": r["ack_at"]}


@router.get("/alerts")
async def list_alerts(request: Request, c: Promotor, status: str = Query("pending", pattern="^(pending|acked|all)$"),
                      source: str | None = Query(None, pattern="^(alert_topic|sync_derived)$"),
                      subject: str | None = Query(None, pattern=r"^V[0-9]{2,}$"), before_id: int | None = Query(None, ge=1),
                      limit: int = Query(50, ge=1, le=200)):
    """Alertas de TODOS los participantes en el alcance del promotor, más nuevas primero (paginación por id)."""
    rows = await request.app.state.pools.api.fetch(
        """SELECT * FROM clinical.alert a
           WHERE a.subject_code IN (SELECT auth.accessible_subjects($1))
             AND ($2 = 'all' OR ($2 = 'pending' AND a.ack_at IS NULL) OR ($2 = 'acked' AND a.ack_at IS NOT NULL))
             AND ($3::text IS NULL OR a.source = $3) AND ($4::text IS NULL OR a.subject_code = $4)
             AND ($5::bigint IS NULL OR a.id < $5)
           ORDER BY a.id DESC LIMIT $6""", c.user_id, status, source, subject, before_id, limit)
    return {"items": [_row(r) for r in rows], "next_before_id": rows[-1]["id"] if len(rows) == limit else None}


@router.get("/alerts/count")
async def pending_count(request: Request, c: Promotor):
    n = await request.app.state.pools.api.fetchval(
        "SELECT count(*) FROM clinical.alert a WHERE a.ack_at IS NULL AND a.subject_code IN (SELECT auth.accessible_subjects($1))", c.user_id)
    return {"pending": n}


class AckMany(BaseModel):
    ids: list[int] = Field(min_length=1, max_length=100)


@router.post("/alerts/ack")
async def ack_many(body: AckMany, request: Request, c: Promotor):
    """Confirma varias alertas a la vez. Solo las del alcance del promotor; las demás se ignoran sin revelar que existen."""
    db = request.app.state.pools.api
    rows = await db.fetch(
        """UPDATE clinical.alert SET ack_by = $1, ack_at = now()
           WHERE id = ANY($2::bigint[]) AND ack_at IS NULL AND subject_code IN (SELECT auth.accessible_subjects($1))
           RETURNING id""", c.user_id, body.ids)
    ids = sorted(r["id"] for r in rows)
    await audit(db, c, "alerts_ack_batch", request, detail={"ids": ids})
    return {"acked": ids}
