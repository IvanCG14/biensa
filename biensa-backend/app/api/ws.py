"""WebSocket /ws. Autenticación por PRIMER MENSAJE ({"type":"auth","token":"<access>"}) en <5 s: el JWT no viaja en la URL
(las URLs acaban en logs de proxies). Sin cookies => no hay riesgo de CSWSH. Se cierra al expirar el token (4401).
Mensajes del cliente: subscribe/unsubscribe {subject}, subscribe_alerts (promotor: alertas de TODO su alcance), ping."""
import asyncio, json, time
import jwt
from fastapi import APIRouter, WebSocket, WebSocketDisconnect
from ..redact import redact_event
from ..security import claims_from_access, decode_token
from .deps import can_access_subject

router = APIRouter()
ALERTS_REFRESH_S = 300          # reevalúa el alcance (participantes nuevos/relevos) cada 5 min


@router.websocket("/ws")
async def ws(sock: WebSocket):
    app = sock.app
    await sock.accept()
    try:
        first = json.loads(await asyncio.wait_for(sock.receive_text(), 5))
        c = claims_from_access(decode_token(app.state.settings, first["token"], "access"))
    except (asyncio.TimeoutError, KeyError, ValueError, TypeError, jwt.InvalidTokenError):
        await sock.close(4401); return
    except WebSocketDisconnect:
        return
    if c.must_change:                                   # contraseña temporal pendiente: sin tiempo real
        await sock.close(4403); return

    q: asyncio.Queue = asyncio.Queue(maxsize=200)
    subs: set[str] = set()                              # participantes con flujo completo (mediciones + alertas + estado)
    alert_subs: set[str] = set()                        # participantes con SOLO alertas (subscribe_alerts)
    alerts_mode, next_refresh = False, 0.0
    hub, pool = app.state.hub, app.state.pools.api

    async def sub(code: str):
        if code in subs: return
        if await can_access_subject(pool, c, code):
            hub.subscribe(code, q); hub.subscribe("alerts:" + code, q); subs.add(code)   # sets: sin duplicados si ya había alertas
            await sock.send_json({"type": "subscribed", "subject": code})
        else:
            await sock.send_json({"type": "error", "error": "sujeto no encontrado", "subject": code})

    async def sub_alerts():
        rows = await pool.fetch("SELECT auth.accessible_subjects($1)", c.user_id)
        codes = {r[0] for r in rows}
        for code in codes - alert_subs:
            hub.subscribe("alerts:" + code, q)
        for code in alert_subs - codes:                 # ya no está en su alcance
            if code not in subs: hub.unsubscribe("alerts:" + code, q)
        alert_subs.clear(); alert_subs.update(codes)
        return len(codes)

    await sock.send_json({"type": "ready", "role": c.role, "locale": c.locale})
    if c.role == "paciente":
        await sub(c.subject_code)
    rx = asyncio.create_task(sock.receive_text()); tx = asyncio.create_task(q.get())
    try:
        while True:
            left = c.exp - time.time()
            if left <= 0:
                await sock.close(4401); return
            if alerts_mode and time.time() >= next_refresh:
                await sub_alerts(); next_refresh = time.time() + ALERTS_REFRESH_S
            done, _ = await asyncio.wait({rx, tx}, timeout=min(left, 30), return_when=asyncio.FIRST_COMPLETED)
            if tx in done:
                ev = tx.result(); tx = asyncio.create_task(q.get())
                if c.role == "paciente":                      # redacción en el SERVIDOR: el paciente nunca recibe etiquetas clínicas
                    ev = redact_event(ev)
                if ev:
                    await sock.send_json(ev)
            if rx in done:
                try: m = json.loads(rx.result())
                except ValueError: m = {}
                kind = m.get("type")
                if kind == "subscribe" and isinstance(m.get("subject"), str) and c.role == "promotor":
                    await sub(m["subject"])
                elif kind == "subscribe_alerts" and c.role == "promotor":
                    alerts_mode = True; n = await sub_alerts(); next_refresh = time.time() + ALERTS_REFRESH_S
                    await sock.send_json({"type": "subscribed_alerts", "count": n})
                elif kind == "unsubscribe" and m.get("subject") in subs:
                    code = m["subject"]; hub.unsubscribe(code, q); subs.discard(code)
                    if code not in alert_subs: hub.unsubscribe("alerts:" + code, q)
                elif kind == "ping":
                    await sock.send_json({"type": "pong"})
                rx = asyncio.create_task(sock.receive_text())
    except WebSocketDisconnect:
        pass
    finally:
        for t in (rx, tx): t.cancel()
        for code in subs: hub.unsubscribe(code, q)
        for code in subs | alert_subs: hub.unsubscribe("alerts:" + code, q)
