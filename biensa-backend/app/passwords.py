"""Contraseñas temporales y política de contraseñas (puro, sin dependencias)."""
import secrets

_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"          # 31 símbolos, sin 0/O/1/I/L (se dictan y teclean en campo)
MIN_LEN = {"paciente": 8, "promotor": 12}
_COMMON = {"12345678", "123456789", "1234567890", "contrasena", "contraseña", "password", "qwertyui", "biensa", "biensa123",
           "11111111", "00000000", "abcd1234", "ecuador", "ecuador123"}


def generate_temp_password() -> str:
    """12 símbolos de 31 (~59 bits) en grupos de 4: K7RM-4XQP-2WNH. Con bloqueo tras 5 intentos es suficiente."""
    raw = "".join(secrets.choice(_ALPHABET) for _ in range(12))
    return "-".join(raw[i:i + 4] for i in range(0, 12, 4))


def validate_new_password(pw: str, username: str, role: str, old: str | None = None) -> dict | None:
    """None si es aceptable; si no, {"code": ..., "min": n}."""
    n = MIN_LEN.get(role, 12)
    if len(pw) < n:
        return {"code": "too_short", "min": n}
    if len(pw) > 128:
        return {"code": "too_long", "max": 128}
    low = pw.lower()
    if username.lower() in low:
        return {"code": "same_as_username"}
    if low in _COMMON or len(set(pw)) < 3:
        return {"code": "too_common"}
    if old is not None and pw == old:
        return {"code": "same_as_old"}
    return None
