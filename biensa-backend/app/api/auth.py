import asyncio, uuid
from datetime import datetime, timedelta, timezone
import jwt
from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, Field
from ..passwords import validate_new_password
from ..refresh_policy import refresh_reuse_decision
from ..security import DUMMY_HASH, decode_token, hash_password, issue_access, issue_refresh, verify_password
from .deps import Any_, AnyMCP, audit

router = APIRouter(prefix="/auth", tags=["auth"])


class LoginIn(BaseModel):
    username: str = Field(min_length=3, max_length=64)
    password: str = Field(min_length=1, max_length=256)

class RefreshIn(BaseModel):
    refresh_token: str

class LogoutIn(BaseModel):
    refresh_token: str

class TokenOut(BaseModel):
    access_token: str; refresh_token: str | None; token_type: str = "bearer"; expires_in: int; role: str; locale: str
    subject_code: str | None; must_change_password: bool = False; can_erase: bool = False

class MePatch(BaseModel):
    locale: str = Field(pattern="^(es|qu)$")

class ChangePasswordIn(BaseModel):
    current_password: str = Field(min_length=1, max_length=256)
    new_password: str = Field(min_length=1, max_length=256)


def _out(access, ttl, refresh, u) -> TokenOut:
    return TokenOut(access_token=access, refresh_token=refresh, expires_in=ttl, role=u["role"], locale=u["locale"],
                    subject_code=u["subject_code"], must_change_password=u["must_change_password"], can_erase=bool(u["can_erase"]))


async def _issue(request: Request, u) -> TokenOut:
    s, db = request.app.state.settings, request.app.state.pools.api
    access, ttl = issue_access(s, u["id"], u["role"], u["subject_code"], u["locale"], u["must_change_password"])
    refresh, jti, exp = issue_refresh(s, u["id"])
    await db.execute("INSERT INTO auth.refresh_token(jti, user_id, expires_at) VALUES($1,$2,$3)", jti, u["id"], exp)
    return _out(access, ttl, refresh, u)


@router.post("/login", response_model=TokenOut)
async def login(body: LoginIn, request: Request):
    s, db = request.app.state.settings, request.app.state.pools.api
    u = await db.fetchrow("SELECT * FROM auth.app_user WHERE username=$1", body.username.lower())
    now = datetime.now(timezone.utc)
    if u and u["locked_until"] and u["locked_until"] > now:
        await asyncio.to_thread(verify_password, DUMMY_HASH, body.password)
        raise HTTPException(429, "cuenta bloqueada temporalmente")
    ok = await asyncio.to_thread(verify_password, u["password_hash"] if u else DUMMY_HASH, body.password) and bool(u and u["is_active"])
    if ok and u["must_change_password"] and u["temp_expires_at"] and u["temp_expires_at"] < now:
        ok = False                                                     # contraseña temporal vencida: el promotor debe restablecerla
        await audit(db, None, "login_temp_expired", request, detail={"user_id": str(u["id"])})
    if not ok:
        if u:
            fails = u["failed_attempts"] + 1
            lock = now + timedelta(minutes=s.lockout_min) if fails >= s.max_failed_logins else None
            await db.execute("UPDATE auth.app_user SET failed_attempts=$2, locked_until=$3 WHERE id=$1", u["id"], 0 if lock else fails, lock)
        await audit(db, None, "login_failed", request, detail={"username": body.username[:64]})
        raise HTTPException(401, "credenciales inválidas")             # mismo mensaje exista o no el usuario
    await db.execute("UPDATE auth.app_user SET failed_attempts=0, locked_until=NULL WHERE id=$1", u["id"])
    await audit(db, None, "login_ok", request, detail={"user_id": str(u["id"])})
    return await _issue(request, u)


@router.post("/refresh", response_model=TokenOut)
async def refresh(body: RefreshIn, request: Request):
    s, db = request.app.state.settings, request.app.state.pools.api
    try:
        d = decode_token(s, body.refresh_token, "refresh")
        jti, uid = uuid.UUID(d["jti"]), uuid.UUID(d["sub"])
    except (jwt.InvalidTokenError, ValueError):
        raise HTTPException(401, "refresh inválido")
    now = datetime.now(timezone.utc)
    theft = False
    grace_user = None
    async with db.acquire() as conn:
        async with conn.transaction():
            # FOR UPDATE: dos solicitudes simultáneas con el mismo token se serializan (la segunda cae en la ventana de gracia)
            row = await conn.fetchrow("SELECT revoked_at, rotated_at FROM auth.refresh_token WHERE jti=$1 AND user_id=$2 FOR UPDATE", jti, uid)
            if not row:
                raise HTTPException(401, "refresh desconocido")
            decision = refresh_reuse_decision(row["revoked_at"], row["rotated_at"], now, s.refresh_grace_s)
            if decision == "theft":
                # Revocar toda la familia y auditar DEBE confirmarse: por eso no se lanza la excepción dentro de la transacción (haría rollback).
                await conn.execute("UPDATE auth.refresh_token SET revoked_at=now() WHERE user_id=$1 AND revoked_at IS NULL", uid)
                await audit(conn, None, "refresh_reuse_detected", request, detail={"user_id": str(uid)})
                theft = True
            else:
                u = await conn.fetchrow("SELECT * FROM auth.app_user WHERE id=$1 AND is_active", uid)
                if not u:
                    raise HTTPException(401, "usuario inactivo")
                if decision == "grace":                                  # el refresh nuevo ya viajó en la cookie de la otra pestaña
                    grace_user = u
                else:
                    await conn.execute("UPDATE auth.refresh_token SET revoked_at=now(), rotated_at=now() WHERE jti=$1", jti)
    if theft:
        raise HTTPException(401, "refresh reutilizado: sesión revocada")
    if grace_user:
        access, ttl = issue_access(s, grace_user["id"], grace_user["role"], grace_user["subject_code"], grace_user["locale"], grace_user["must_change_password"])
        return _out(access, ttl, None, grace_user)
    return await _issue(request, u)


@router.post("/logout", status_code=204)
async def logout(body: LogoutIn, request: Request):
    """El refresh token es la credencial: permite cerrar sesión aunque el access token ya haya expirado (BFF)."""
    try:
        d = decode_token(request.app.state.settings, body.refresh_token, "refresh")
        await request.app.state.pools.api.execute("UPDATE auth.refresh_token SET revoked_at=now() WHERE jti=$1 AND revoked_at IS NULL", uuid.UUID(d["jti"]))
    except (jwt.InvalidTokenError, ValueError):
        pass


@router.post("/change-password", response_model=TokenOut)
async def change_password(body: ChangePasswordIn, request: Request, c: AnyMCP):
    """Cambio voluntario u obligatorio (contraseña temporal). Revoca TODAS las sesiones y abre una nueva."""
    db = request.app.state.pools.api
    u = await db.fetchrow("SELECT * FROM auth.app_user WHERE id=$1 AND is_active", c.user_id)
    if not u or not await asyncio.to_thread(verify_password, u["password_hash"], body.current_password):
        await audit(db, c, "password_change_failed", request)
        raise HTTPException(422, {"code": "wrong_current"})
    err = validate_new_password(body.new_password, u["username"], u["role"], old=body.current_password)
    if err:
        raise HTTPException(422, err)
    new_hash = await asyncio.to_thread(hash_password, body.new_password)
    async with db.acquire() as conn, conn.transaction():
        await conn.execute("UPDATE auth.app_user SET password_hash=$2, must_change_password=false, temp_expires_at=NULL, password_changed_at=now(), "
                           "failed_attempts=0, locked_until=NULL WHERE id=$1", c.user_id, new_hash)
        await conn.execute("UPDATE auth.refresh_token SET revoked_at=now() WHERE user_id=$1 AND revoked_at IS NULL", c.user_id)
        await audit(conn, c, "password_changed", request)
    u = await db.fetchrow("SELECT * FROM auth.app_user WHERE id=$1", c.user_id)
    return await _issue(request, u)

@router.get("/me")
async def me(request: Request, c: AnyMCP):
    can_erase = bool(await request.app.state.pools.api.fetchval("SELECT can_erase FROM auth.app_user WHERE id=$1", c.user_id))
    return {"user_id": str(c.user_id), "role": c.role, "subject_code": c.subject_code, "locale": c.locale, "must_change_password": c.must_change, "can_erase": can_erase}


@router.patch("/me")
async def patch_me(body: MePatch, request: Request, c: AnyMCP):
    """Persiste el idioma y devuelve un access token nuevo (el claim `loc` viaja en el JWT y en el `ready` del WebSocket)."""
    s, db = request.app.state.settings, request.app.state.pools.api
    await db.execute("UPDATE auth.app_user SET locale=$2 WHERE id=$1 AND is_active", c.user_id, body.locale)
    access, ttl = issue_access(s, c.user_id, c.role, c.subject_code, body.locale, c.must_change)
    return {"access_token": access, "expires_in": ttl, "locale": body.locale}
