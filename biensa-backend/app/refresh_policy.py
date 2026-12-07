"""Política de reutilización de refresh tokens (pura, testeable).
 - 'rotate': token vigente -> rotar normalmente.
 - 'grace' : token ya rotado hace <= grace_s segundos (pestañas/solicitudes simultáneas): emitir solo access token, SIN nuevo refresh.
 - 'theft' : token revocado por logout/robo, o rotado hace más de grace_s: revocar toda la familia.
"""
from datetime import datetime


def refresh_reuse_decision(revoked_at: datetime | None, rotated_at: datetime | None, now: datetime, grace_s: int) -> str:
    if revoked_at is None:
        return "rotate"
    if rotated_at is not None and 0 <= (now - rotated_at).total_seconds() <= grace_s:
        return "grace"
    return "theft"
