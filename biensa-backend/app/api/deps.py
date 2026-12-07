from __future__ import annotations
import json
from typing import Annotated
import jwt
from fastapi import Depends, HTTPException, Request
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from ..security import Claims, claims_from_access, decode_token

bearer = HTTPBearer(auto_error=False)


def _decode(request: Request, cred: HTTPAuthorizationCredentials | None) -> Claims:
    if not cred:
        raise HTTPException(401, "no autenticado", headers={"WWW-Authenticate": "Bearer"})
    try:
        return claims_from_access(decode_token(request.app.state.settings, cred.credentials, "access"))
    except jwt.InvalidTokenError:
        raise HTTPException(401, "token inválido o expirado", headers={"WWW-Authenticate": "Bearer"})


def get_claims_any(request: Request, cred: Annotated[HTTPAuthorizationCredentials | None, Depends(bearer)]) -> Claims:
    """Token válido, incluso si la persona debe cambiar su contraseña (solo /auth/me, /auth/change-password)."""
    return _decode(request, cred)


def get_claims(request: Request, cred: Annotated[HTTPAuthorizationCredentials | None, Depends(bearer)]) -> Claims:
    c = _decode(request, cred)
    if c.must_change:
        raise HTTPException(403, "password_change_required")      # contraseña temporal: nada funciona hasta cambiarla
    return c


def require_role(*roles: str):
    def dep(c: Annotated[Claims, Depends(get_claims)]) -> Claims:
        if c.role not in roles:
            raise HTTPException(403, "rol sin permiso")
        return c
    return dep


Any_ = Annotated[Claims, Depends(get_claims)]
AnyMCP = Annotated[Claims, Depends(get_claims_any)]
Promotor = Annotated[Claims, Depends(require_role("promotor"))]


async def can_access_subject(pool, c: Claims, code: str) -> bool:
    if c.role == "paciente":
        return c.subject_code == code                       # un paciente solo ve su propio seudónimo
    return bool(await pool.fetchval("SELECT 1 FROM auth.accessible_subjects($1) AS s(code) WHERE s.code = $2", c.user_id, code))


async def assert_subject_access(request: Request, c: Claims, code: str):
    if not await can_access_subject(request.app.state.pools.api, c, code):
        raise HTTPException(404, "sujeto no encontrado")     # 404 y no 403: no revela qué códigos existen


async def audit(pool, c: Claims | None, action: str, request: Request | None = None, subject: str | None = None, detail: dict | None = None):
    ip = request.client.host if request and request.client else None
    await pool.execute("INSERT INTO audit.access_log(user_id, role, action, subject_code, ip, detail) VALUES($1,$2,$3,$4,$5::inet,$6::jsonb)",
                       c.user_id if c else None, c.role if c else None, action, subject, ip, json.dumps(detail or {}))
