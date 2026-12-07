import asyncio
import asyncpg
from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, Field
from ..security import verify_password
from .deps import Promotor, assert_subject_access, audit

router = APIRouter(tags=["identity"])


@router.get("/subjects/{code}/identity")
async def read_identity(code: str, request: Request, c: Promotor):
    """ÚNICO endpoint que descifra PII. Solo promotor con alcance sobre el sujeto; cada acceso queda auditado (identity_read).
    (Restituido en 4.6: se omitió al reescribir subjects.py en 4.2. Si tu subjects.py ya lo define, borra esta copia o la tuya: no deben coexistir.)"""
    await assert_subject_access(request, c, code)
    pools = request.app.state.pools
    r = await pools.identity.fetchrow("SELECT * FROM identity.person WHERE subject_code=$1", code)
    if not r:
        raise HTTPException(404, "sin identidad registrada")
    cipher, pid = request.app.state.cipher, str(r["person_id"])
    await audit(pools.identity, c, "identity_read", request, code)
    dec = lambda b, f: cipher.decrypt(b, pid, f) if b else None
    return {"subject_code": code, "id_type": r["id_type"], "national_id": dec(r["national_id_enc"], "national_id"),
            "full_name": dec(r["full_name_enc"], "full_name"), "birth_date": dec(r["birth_date_enc"], "birth_date"), "phone": dec(r["phone_enc"], "phone")}


class EraseIn(BaseModel):
    reason: str = Field(min_length=10, max_length=500)       # motivo obligatorio (queda en auditoría; sin datos personales)
    confirm_code: str = Field(min_length=3, max_length=16)   # el promotor escribe el código del participante
    password: str = Field(min_length=1, max_length=256)      # reautenticación: tabletas compartidas con sesión abierta


@router.delete("/subjects/{code}/identity")
async def erase_identity(code: str, body: EraseIn, request: Request, c: Promotor):
    """Supresión LOPDP: borra PII y consentimiento de forma física e irreversible; conserva mediciones sin vínculo a la persona."""
    await assert_subject_access(request, c, code)
    pools = request.app.state.pools
    u = await pools.identity.fetchrow("SELECT password_hash, can_erase FROM auth.app_user WHERE id=$1 AND is_active", c.user_id)
    if not u or not u["can_erase"]:
        await audit(pools.identity, c, "subject_erase_denied", request, code)
        raise HTTPException(403, {"code": "erase_not_allowed"})
    if body.confirm_code.strip().upper() != code:
        raise HTTPException(422, {"code": "confirm_mismatch"})
    if not await asyncio.to_thread(verify_password, u["password_hash"], body.password):
        await audit(pools.identity, c, "subject_erase_bad_password", request, code)
        raise HTTPException(422, {"code": "wrong_password"})
    try:
        await pools.identity.fetchval("SELECT identity.erase_subject($1, $2, $3)", code, c.user_id, body.reason.strip())
    except asyncpg.PostgresError as e:
        if "already_erased" in str(e):
            raise HTTPException(409, {"code": "already_erased"})
        if "subject_not_found" in str(e):
            raise HTTPException(404, "sujeto no encontrado")
        raise
    return {"status": "withdrawn"}
