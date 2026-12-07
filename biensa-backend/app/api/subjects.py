import asyncio, uuid
from datetime import date, datetime, timedelta, timezone
import asyncpg
from fastapi import APIRouter, HTTPException, Query, Request, Response
from pydantic import BaseModel, Field
from ..crypto import validate_cedula
from ..passwords import generate_temp_password
from ..security import hash_password
from .deps import Promotor, assert_subject_access, audit

router = APIRouter(tags=["subjects"])
NO_STORE = "no-store"


class SubjectIn(BaseModel):
    full_name: str = Field(min_length=3, max_length=200)
    id_type: str = Field(pattern="^(cedula|passport)$")
    national_id: str = Field(min_length=5, max_length=20)
    birth_date: date | None = None
    phone: str | None = Field(default=None, max_length=20)
    sex: str | None = Field(default=None, pattern="^[FMX]$")
    age_band: str | None = Field(default=None, pattern=r"^[0-9]{1,2}-[0-9]{1,2}$|^[0-9]{2}\+$")
    community_code: str = Field(pattern=r"^[A-Z0-9-]{2,16}$")
    consent_version: str = Field(min_length=1, max_length=32)
    consent_data_processing: bool                                   # LOPDP: sin consentimiento expreso no hay registro


class AssignIn(BaseModel):
    device_id: str = Field(pattern=r"^BIENSA-[0-9]{4}$")


class UserIn(BaseModel):
    locale: str = Field(default="es", pattern="^(es|qu)$")


# ───────────────────────────── comunidades ─────────────────────────────
@router.get("/communities")
async def my_communities(request: Request, c: Promotor):
    rows = await request.app.state.pools.api.fetch(
        """SELECT c.code, c.name, c.parish, c.canton, c.province FROM clinical.community c
           JOIN auth.promotor_community pc ON pc.community_code = c.code
           WHERE pc.user_id=$1 AND c.active ORDER BY c.province, c.canton, c.parish, c.name""", c.user_id)
    return [dict(r) for r in rows]


# ───────────────────────────── participantes ─────────────────────────────
@router.post("/subjects", status_code=201)
async def create_subject(body: SubjectIn, request: Request, c: Promotor):
    if not body.consent_data_processing:
        raise HTTPException(422, "se requiere consentimiento de tratamiento de datos")
    if body.id_type == "cedula" and not validate_cedula(body.national_id):
        raise HTTPException(422, "cédula inválida")
    cipher, pid = request.app.state.cipher, uuid.uuid4()
    enc = lambda v, f: cipher.encrypt(v, str(pid), f) if v else None
    try:
        async with request.app.state.pools.identity.acquire() as conn, conn.transaction():
            in_scope = await conn.fetchval(
                """SELECT 1 FROM auth.promotor_community pc JOIN clinical.community cm ON cm.code = pc.community_code
                   WHERE pc.user_id=$1 AND pc.community_code=$2 AND cm.active""", c.user_id, body.community_code)
            if not in_scope:
                raise HTTPException(403, "comunidad fuera de tu alcance")
            code = await conn.fetchval("INSERT INTO clinical.subject(sex, age_band, community_code) VALUES($1,$2,$3) RETURNING code",
                                       body.sex, body.age_band, body.community_code)
            await conn.execute(
                "INSERT INTO identity.person(person_id, subject_code, id_type, national_id_hash, national_id_enc, full_name_enc, birth_date_enc, phone_enc, key_version, created_by) "
                "VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)", pid, code, body.id_type, cipher.blind_index(body.national_id),
                enc(body.national_id, "national_id"), enc(body.full_name.strip(), "full_name"),
                enc(body.birth_date.isoformat() if body.birth_date else None, "birth_date"), enc(body.phone, "phone"), cipher.version, c.user_id)
            await conn.execute("INSERT INTO identity.consent(person_id, purpose, version) VALUES($1,'data_processing',$2),($1,'screening',$2)", pid, body.consent_version)
            await conn.execute("INSERT INTO audit.access_log(user_id, role, action, subject_code, detail) VALUES($1,'promotor','subject_create',$2,$3::jsonb)",
                               c.user_id, code, '{"community":"%s"}' % body.community_code)
    except asyncpg.UniqueViolationError:
        raise HTTPException(409, "documento ya registrado")          # no se revela el código existente
    return {"subject_code": code}


_SUBJECT_COLS = """s.code, s.status, s.sex, s.age_band, s.enrolled_at, s.community_code, cm.name AS community_name,
                   a.device_id, (u.id IS NOT NULL) AS has_user"""
_SUBJECT_JOINS = """FROM clinical.subject s
                    LEFT JOIN clinical.community cm ON cm.code = s.community_code
                    LEFT JOIN device.assignment a ON a.subject_code = s.code AND a.released_at IS NULL
                    LEFT JOIN auth.app_user u ON u.subject_code = s.code"""


@router.get("/subjects")
async def list_subjects(request: Request, c: Promotor, community: str | None = Query(None, pattern=r"^[A-Z0-9-]{2,16}$"),
                        q: str | None = Query(None, pattern=r"^[Vv0-9]{1,6}$")):
    rows = await request.app.state.pools.api.fetch(
        f"""SELECT {_SUBJECT_COLS} {_SUBJECT_JOINS}
            WHERE s.code IN (SELECT auth.accessible_subjects($1))
              AND ($2::text IS NULL OR s.community_code = $2)
              AND ($3::text IS NULL OR s.code ILIKE $3 || '%')
            ORDER BY length(s.code), s.code LIMIT 500""", c.user_id, community, q)
    return [dict(r) for r in rows]


@router.get("/subjects/{code}")
async def get_subject(code: str, request: Request, c: Promotor):
    await assert_subject_access(request, c, code)
    db = request.app.state.pools.api
    r = await db.fetchrow(f"SELECT {_SUBJECT_COLS}, a.assigned_at, ds.st, ds.rssi, ds.last_seen_at, u.username, u.must_change_password, u.temp_expires_at "
                          f"{_SUBJECT_JOINS} LEFT JOIN device.status ds ON ds.device_id = a.device_id WHERE s.code=$1", code)
    if not r:
        raise HTTPException(404, "sujeto no encontrado")
    return {"code": r["code"], "status": r["status"], "sex": r["sex"], "age_band": r["age_band"], "enrolled_at": r["enrolled_at"],
            "community": {"code": r["community_code"], "name": r["community_name"]} if r["community_code"] else None,
            "device": {"device_id": r["device_id"], "assigned_at": r["assigned_at"], "st": r["st"], "rssi": r["rssi"], "last_seen_at": r["last_seen_at"]} if r["device_id"] else None,
            "user": {"username": r["username"], "must_change_password": r["must_change_password"], "temp_expires_at": r["temp_expires_at"]} if r["has_user"] else None}


# ───────────────────────────── acceso del participante (rol paciente) ─────────────────────────────
@router.post("/subjects/{code}/user", status_code=201)
async def create_patient_user(code: str, request: Request, response: Response, c: Promotor, body: UserIn = UserIn()):
    """Crea el acceso del participante con contraseña temporal (se muestra UNA vez) y cambio obligatorio al primer ingreso."""
    await assert_subject_access(request, c, code)
    s, db = request.app.state.settings, request.app.state.pools.api
    st = await db.fetchval("SELECT status FROM clinical.subject WHERE code=$1", code)
    if st != "active":
        raise HTTPException(409, "participante retirado")
    pw, exp = generate_temp_password(), datetime.now(timezone.utc) + timedelta(hours=s.temp_password_hours)
    username = code.lower()                                           # seudónimo: el usuario no contiene PII
    pw_hash = await asyncio.to_thread(hash_password, pw)
    try:
        await db.execute("INSERT INTO auth.app_user(username, password_hash, role, subject_code, locale, must_change_password, temp_expires_at) "
                         "VALUES($1,$2,'paciente',$3,$4,true,$5)", username, pw_hash, code, body.locale, exp)
    except asyncpg.UniqueViolationError:
        raise HTTPException(409, "el participante ya tiene acceso")
    await audit(db, c, "patient_user_create", request, code)          # nunca se registra la contraseña
    response.headers["Cache-Control"] = NO_STORE
    return {"username": username, "temp_password": pw, "expires_at": exp}


@router.post("/subjects/{code}/user/reset-password")
async def reset_patient_password(code: str, request: Request, response: Response, c: Promotor):
    await assert_subject_access(request, c, code)
    s, db = request.app.state.settings, request.app.state.pools.api
    pw, exp = generate_temp_password(), datetime.now(timezone.utc) + timedelta(hours=s.temp_password_hours)
    pw_hash = await asyncio.to_thread(hash_password, pw)
    async with db.acquire() as conn, conn.transaction():
        uid = await conn.fetchval("UPDATE auth.app_user SET password_hash=$2, must_change_password=true, temp_expires_at=$3, failed_attempts=0, locked_until=NULL "
                                  "WHERE subject_code=$1 AND role='paciente' RETURNING id", code, pw_hash, exp)
        if not uid:
            raise HTTPException(404, "el participante no tiene acceso")
        await conn.execute("UPDATE auth.refresh_token SET revoked_at=now() WHERE user_id=$1 AND revoked_at IS NULL", uid)   # cierra sus sesiones
        await audit(conn, c, "patient_password_reset", request, code)
    response.headers["Cache-Control"] = NO_STORE
    return {"username": code.lower(), "temp_password": pw, "expires_at": exp}


# ───────────────────────────── equipos ─────────────────────────────
@router.post("/subjects/{code}/assignment", status_code=201)
async def assign_device(code: str, body: AssignIn, request: Request, c: Promotor):
    await assert_subject_access(request, c, code)
    db = request.app.state.pools.api
    try:
        async with db.acquire() as conn, conn.transaction():
            if await conn.fetchval("SELECT status FROM clinical.subject WHERE code=$1", code) != "active":
                raise HTTPException(409, "participante retirado")
            if not await conn.fetchval("SELECT 1 FROM device.device WHERE device_id=$1", body.device_id):
                raise HTTPException(404, "dispositivo no registrado (aún no ha publicado)")
            at = await conn.fetchval("INSERT INTO device.assignment(device_id, subject_code, assigned_by) VALUES($1,$2,$3) RETURNING assigned_at",
                                     body.device_id, code, c.user_id)
            # Datos que llegaron sin dueño desde el instante de la asignación (reloj/ráfagas): se concilian. Nunca hacia atrás.
            await conn.execute("UPDATE clinical.measurement SET subject_code=$2 WHERE device_id=$1 AND subject_code IS NULL AND ts >= $3", body.device_id, code, at)
            await conn.execute("UPDATE clinical.alert SET subject_code=$2 WHERE device_id=$1 AND subject_code IS NULL AND ts >= $3", body.device_id, code, at)
    except asyncpg.ExclusionViolationError:
        raise HTTPException(409, "el dispositivo o el sujeto ya tienen una asignación vigente")
    await audit(db, c, "device_assign", request, code, {"device": body.device_id})
    return {"subject_code": code, "device_id": body.device_id, "assigned_at": at}


@router.delete("/subjects/{code}/assignment", status_code=204)
async def release_device(code: str, request: Request, c: Promotor):
    await assert_subject_access(request, c, code)
    n = await request.app.state.pools.api.execute("UPDATE device.assignment SET released_at=now() WHERE subject_code=$1 AND released_at IS NULL", code)
    if n == "UPDATE 0":
        raise HTTPException(404, "sin asignación vigente")
    await audit(request.app.state.pools.api, c, "device_release", request, code)


@router.get("/devices")
async def list_devices(request: Request, c: Promotor, available: bool = False):
    rows = await request.app.state.pools.api.fetch(
        """SELECT d.device_id, s.st, s.fw, s.rssi, s.backlog, s.last_seen_at, a.subject_code
           FROM device.device d LEFT JOIN device.status s USING (device_id)
           LEFT JOIN device.assignment a ON a.device_id = d.device_id AND a.released_at IS NULL
           WHERE (a.subject_code IS NULL OR a.subject_code IN (SELECT auth.accessible_subjects($1)))
             AND (NOT $2::bool OR a.subject_code IS NULL)
           ORDER BY d.device_id""", c.user_id, available)
    return [dict(r) for r in rows]
