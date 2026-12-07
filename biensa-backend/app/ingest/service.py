"""Persistencia de mensajes MQTT. Reglas:
 - Idempotente: INSERT ... ON CONFLICT DO NOTHING sobre (device_id, boot_id, seq). Solo lo REALMENTE insertado dispara eventos.
 - handle() LANZA excepción ante fallo de BD (=> el consumidor NO confirma el PUBACK y el broker reentrega).
 - Un mensaje inválido NO lanza: va a ops.ingest_reject y se confirma (si no, quedaría reentregándose para siempre).
 - Sujeto = asignación vigente del wearable en el instante ts del registro (NULL si no había: se concilia al asignar).
"""
from __future__ import annotations
import logging
from datetime import datetime, timedelta, timezone
import asyncpg
from ..config import Settings
from . import protocol as P
from .hub import Hub

log = logging.getLogger("biensa.ingest")

SUBJECT_AT = """(SELECT a.subject_code FROM device.assignment a
                  WHERE a.device_id = {dev} AND a.assigned_at <= {ts}
                    AND (a.released_at IS NULL OR {ts} < a.released_at) LIMIT 1)"""

SQL_BATCH = f"""
WITH incoming AS (
  SELECT * FROM unnest($2::bigint[], $3::bigint[], $4::bigint[], $5::timestamptz[], $6::bool[], $7::int[], $8::int[],
                       $9::int[], $10::int[], $11::int[], $12::int[], $13::int[])
       AS x(boot_id, seq, uptime_s, ts, ts_valid, hr_ecg_x10, hr_ppg_x10, rr_ms, rr_cv_x1000, emg_rms, quality, flags)
), ins AS (
  INSERT INTO clinical.measurement (device_id, boot_id, seq, uptime_s, ts, ts_valid, received_at, via, hr_ecg_x10,
         hr_ppg_x10, rr_ms, rr_cv_x1000, emg_rms, quality, flags, subject_code)
  SELECT $1::text, i.boot_id, i.seq, i.uptime_s, i.ts, i.ts_valid, $14::timestamptz, $15::text, i.hr_ecg_x10,
         i.hr_ppg_x10, i.rr_ms, i.rr_cv_x1000, i.emg_rms, i.quality, i.flags,
         {SUBJECT_AT.format(dev='$1::text', ts='i.ts')}
  FROM incoming i
  ON CONFLICT ON CONSTRAINT measurement_dedup DO NOTHING
  RETURNING boot_id, seq, ts, ts_valid, hr_ecg_x10, hr_ppg_x10, rr_ms, rr_cv_x1000, emg_rms, quality, flags, subject_code
) SELECT * FROM ins ORDER BY boot_id, seq"""

SQL_ALERT = f"""
INSERT INTO clinical.alert (device_id, boot_id, seq, ev, alert_mask, ts, ts_valid, received_at, hr_x10, quality, flags,
                            source, is_historical, subject_code)
SELECT $1::text, $2::bigint, $3::bigint, $4::smallint, $5::smallint, $6::timestamptz, $7::bool, $8::timestamptz,
       $9::int, $10::smallint, $11::int, $12::text, $13::bool,
       {SUBJECT_AT.format(dev='$1::text', ts='$6::timestamptz')}
ON CONFLICT ON CONSTRAINT alert_dedup DO NOTHING
RETURNING id, subject_code"""


class IngestService:
    def __init__(self, pool: asyncpg.Pool, hub: Hub, s: Settings):
        self.pool, self.hub, self.s = pool, hub, s

    async def handle(self, topic: str, payload: bytes, retained: bool = False, received_at: datetime | None = None):
        received_at = received_at or datetime.now(timezone.utc)
        try:
            device_id, kind = P.parse_topic(topic)
            if kind == "cmd":
                return                                   # nuestro propio tópico de salida: ignorar
            msg = P.decode(kind, payload)
        except P.ProtocolError as e:
            await self._reject(topic, payload, str(e)); return
        out: list[tuple[str | None, dict]] = []          # eventos WebSocket: se difunden SOLO tras el commit
        async with self.pool.acquire() as conn:
            async with conn.transaction():
                await conn.execute("INSERT INTO device.device(device_id) VALUES($1) ON CONFLICT DO NOTHING", device_id)
                if kind in ("tele", "sync"):
                    await self._batch(conn, device_id, kind, msg, received_at, out)
                elif kind == "alert":
                    await self._alert(conn, device_id, msg, received_at, out)
                else:
                    await self._status(conn, device_id, msg, retained, received_at, out)
        for code, ev in out:
            self.hub.publish(code, ev)

    # ------------------------------------------------------------------ tele / sync
    async def _batch(self, conn, dev: str, kind: str, b: P.Batch, now: datetime, out: list):
        recs = sorted(b.records, key=lambda r: (r.b, r.s))
        tss = [P.resolve_ts(r.t, r.f, now) for r in recs]
        rows = await conn.fetch(
            SQL_BATCH, dev, [r.b for r in recs], [r.s for r in recs], [r.u for r in recs], [t for t, _ in tss],
            [v for _, v in tss], [r.h for r in recs], [r.p for r in recs], [r.rr for r in recs], [r.cv for r in recs],
            [r.e for r in recs], [r.q for r in recs], [r.f for r in recs], now, kind)
        await self._touch(conn, dev, now)
        dup = len(recs) - len(rows)
        if dup:
            log.info("%s %s: %d duplicado(s) descartado(s) por (device,b,s)", dev, kind, dup)
        if kind == "tele":
            for r in rows:
                out.append((r["subject_code"], {"type": "measurement", "subject": r["subject_code"], "device": dev, "b": r["boot_id"], "s": r["seq"],
                    "ts": r["ts"].isoformat(), "ts_valid": r["ts_valid"], "hr_ecg_bpm": r["hr_ecg_x10"] / 10 or None,
                    "hr_ppg_bpm": r["hr_ppg_x10"] / 10 or None, "rr_ms": r["rr_ms"], "rr_cv": r["rr_cv_x1000"] / 1000,
                    "emg_rms": r["emg_rms"], "quality": r["quality"], "flags": P.decode_flags(r["flags"])}))
        else:
            await self._derive_offline_alerts(conn, dev, rows, now)

    async def _derive_offline_alerts(self, conn, dev: str, rows, now: datetime):
        """Las alertas ocurridas offline llegan SOLO como flags en /sync. Una alerta histórica por episodio (flanco de subida)."""
        flags = {(r["boot_id"], r["seq"]): r["flags"] for r in rows}
        for r in rows:
            mask = r["flags"] & P.ALERT_MASK
            if not (r["flags"] & P.F_STORED_OFFLINE) or not mask:
                continue
            prev = flags.get((r["boot_id"], r["seq"] - 1))
            if prev is None:
                prev = await conn.fetchval("SELECT flags FROM clinical.measurement WHERE device_id=$1 AND boot_id=$2 AND seq=$3",
                                           dev, r["boot_id"], r["seq"] - 1)
            if prev is not None and prev & mask == mask:
                continue                                   # el episodio ya estaba en curso
            await conn.fetchrow(SQL_ALERT, dev, r["boot_id"], r["seq"], 1, mask, r["ts"], r["ts_valid"], now,
                                r["hr_ecg_x10"], r["quality"], r["flags"], "sync_derived", True)

    # ------------------------------------------------------------------ alert
    async def _alert(self, conn, dev: str, a: P.Alert, now: datetime, out: list):
        ts, valid = P.resolve_ts(a.t, a.f, now)
        stale = valid and (now - ts) > timedelta(seconds=self.s.alert_stale_s)   # p. ej. el backend estuvo caído
        row = await conn.fetchrow(SQL_ALERT, dev, a.b, a.s, a.ev, a.a, ts, valid, now, a.h, a.q, a.f, "alert_topic", stale)
        await self._touch(conn, dev, now)
        if row and not stale:
            out.append(("alerts:" + row["subject_code"] if row["subject_code"] else None, {"type": "alert", "id": row["id"], "subject": row["subject_code"], "device": dev,
                "ev": a.ev, "mask": a.a, "flags": [n for bit, n in P.FLAG_NAMES.items() if a.a & bit], "hr_bpm": a.h / 10 or None,
                "ts": ts.isoformat()}))

    # ------------------------------------------------------------------ status
    async def _status(self, conn, dev: str, st: P.Status, retained: bool, now: datetime, out: list):
        prev = await conn.fetchrow("SELECT st, boot_id FROM device.status WHERE device_id=$1 FOR UPDATE", dev)
        await conn.execute(
            """INSERT INTO device.status(device_id, st, fw, boot_id, backlog, rssi, battery_mv, status_at, last_seen_at)
               VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)
               ON CONFLICT (device_id) DO UPDATE SET st=EXCLUDED.st, fw=COALESCE(EXCLUDED.fw, device.status.fw),
                 boot_id=COALESCE(EXCLUDED.boot_id, device.status.boot_id), backlog=COALESCE(EXCLUDED.backlog, device.status.backlog),
                 rssi=COALESCE(EXCLUDED.rssi, device.status.rssi), battery_mv=COALESCE(EXCLUDED.battery_mv, device.status.battery_mv),
                 status_at=EXCLUDED.status_at,
                 last_seen_at=COALESCE(EXCLUDED.last_seen_at, device.status.last_seen_at)""",
            dev, st.st, st.fw, st.b, st.bk, st.rssi, st.bat, now, None if (retained or st.st == "offline") else now)
        changed = prev is None or prev["st"] != st.st or (st.b is not None and prev["boot_id"] != st.b)
        if changed or not retained:                         # un retenido idéntico (replay al reconectar) no duplica el evento
            await conn.execute("INSERT INTO device.status_event(device_id, st, fw, boot_id, backlog, rssi, battery_mv, received_at) "
                               "VALUES($1,$2,$3,$4,$5,$6,$7,$8)", dev, st.st, st.fw, st.b, st.bk, st.rssi, st.bat, now)
        code = await conn.fetchval(f"SELECT {SUBJECT_AT.format(dev='$1::text', ts='$2::timestamptz')}", dev, now)
        out.append((code, {"type": "device_status", "subject": code, "device": dev, "st": st.st, "rssi": st.rssi, "backlog": st.bk}))

    # ------------------------------------------------------------------ utilidades
    async def _touch(self, conn, dev: str, now: datetime):
        await conn.execute("INSERT INTO device.status(device_id, last_seen_at) VALUES($1,$2) "
                           "ON CONFLICT (device_id) DO UPDATE SET last_seen_at=EXCLUDED.last_seen_at", dev, now)

    async def _reject(self, topic: str, payload: bytes, reason: str):
        log.warning("payload rechazado %s: %s", topic, reason)
        await self.pool.execute("INSERT INTO ops.ingest_reject(topic, payload, reason) VALUES($1,$2,$3)",
                                topic[:200], payload[:4096], reason[:300])
