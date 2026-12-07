"""Contraseñas (argon2id) y JWT (HS256). Access token corto (15 min) + refresh con rotación y detección de reutilización."""
from __future__ import annotations
import uuid
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
import jwt
from argon2 import PasswordHasher
from argon2.exceptions import VerifyMismatchError, InvalidHashError
from .config import Settings

_ph = PasswordHasher()                       # argon2id con parámetros por defecto de argon2-cffi
DUMMY_HASH = _ph.hash("biensa-dummy")        # igualar tiempos cuando el usuario no existe


def hash_password(p: str) -> str:
    return _ph.hash(p)


def verify_password(hashed: str, p: str) -> bool:
    try:
        return _ph.verify(hashed, p)
    except (VerifyMismatchError, InvalidHashError):
        return False


@dataclass(frozen=True)
class Claims:
    user_id: uuid.UUID
    role: str                    # 'promotor' | 'paciente'
    subject_code: str | None
    locale: str
    exp: int
    must_change: bool = False


def _now() -> datetime:
    return datetime.now(timezone.utc)


def issue_access(s: Settings, user_id, role: str, subject_code: str | None, locale: str, must_change: bool = False) -> tuple[str, int]:
    exp = _now() + timedelta(minutes=s.access_ttl_min)
    tok = jwt.encode({"iss": s.jwt_issuer, "aud": s.jwt_audience, "sub": str(user_id), "typ": "access", "role": role,
                      "subj": subject_code, "loc": locale, "mcp": must_change, "iat": _now(), "exp": exp, "jti": str(uuid.uuid4())},
                     s.jwt_secret.get_secret_value(), algorithm="HS256")
    return tok, s.access_ttl_min * 60


def issue_refresh(s: Settings, user_id) -> tuple[str, uuid.UUID, datetime]:
    jti, exp = uuid.uuid4(), _now() + timedelta(days=s.refresh_ttl_days)
    tok = jwt.encode({"iss": s.jwt_issuer, "aud": s.jwt_audience, "sub": str(user_id), "typ": "refresh",
                      "iat": _now(), "exp": exp, "jti": str(jti)}, s.jwt_secret.get_secret_value(), algorithm="HS256")
    return tok, jti, exp


def decode_token(s: Settings, token: str, typ: str) -> dict:
    """Lanza jwt.InvalidTokenError si es inválido/expirado/audiencia incorrecta/tipo distinto. Algoritmo fijado (anti 'alg=none')."""
    d = jwt.decode(token, s.jwt_secret.get_secret_value(), algorithms=["HS256"], audience=s.jwt_audience,
                   issuer=s.jwt_issuer, options={"require": ["exp", "iat", "sub", "jti", "iss", "aud"]})
    if d.get("typ") != typ:
        raise jwt.InvalidTokenError("tipo de token incorrecto")
    return d


def claims_from_access(d: dict) -> Claims:
    return Claims(user_id=uuid.UUID(d["sub"]), role=d["role"], subject_code=d.get("subj"), locale=d.get("loc", "es"), exp=d["exp"], must_change=bool(d.get("mcp", False)))
