"""Contrato MQTT v1 de Biensa (ver biensa-broker/schema/biensa-payload.schema.json). Módulo puro: sin I/O, sin dependencias.

Principios:
 - La identidad del dispositivo sale del TÓPICO (la ACL %u lo garantiza), nunca del payload.
 - Lector tolerante con claves desconocidas (compatibilidad hacia adelante), estricto con tipos y rangos.
 - Todo en enteros, tal como los emite el firmware (sin floats).
"""
from __future__ import annotations
import json, re
from dataclasses import dataclass
from datetime import datetime, timezone, timedelta

# ---- Flags del campo f (README de la Fase 2) ----
F_ARTIFACT_EMG, F_LEAD_OFF, F_WARMUP, F_ADC_GAP = 1, 2, 4, 8
F_HR_HIGH, F_HR_LOW, F_IRREGULAR, F_PPG_MISMATCH = 16, 32, 64, 128
F_STORED_OFFLINE, F_TIME_VALID = 512, 1024
ALERT_MASK = F_HR_HIGH | F_HR_LOW | F_IRREGULAR          # 112
FLAG_NAMES = {1: "ARTIFACT_EMG", 2: "LEAD_OFF", 4: "WARMUP", 8: "ADC_GAP", 16: "HR_HIGH", 32: "HR_LOW",
              64: "IRREGULAR", 128: "PPG_MISMATCH", 512: "STORED_OFFLINE", 1024: "TIME_VALID"}

TOPIC_RE = re.compile(r"^biensa/v1/(BIENSA-[0-9]{4})/(tele|sync|alert|status|cmd)$")
EPOCH_MIN = datetime(2020, 1, 1, tzinfo=timezone.utc)      # RTC con fecha anterior = no confiable


class ProtocolError(ValueError):
    """Payload o tópico que viola el contrato v1 (va a cuarentena, no se reintenta)."""


def decode_flags(f: int) -> list[str]:
    return [n for bit, n in FLAG_NAMES.items() if f & bit]


# ---------------------------------------------------------------- modelos
@dataclass(frozen=True)
class Record:
    b: int; s: int; u: int; t: int; h: int; p: int; rr: int; cv: int; e: int; q: int; f: int

@dataclass(frozen=True)
class Batch:
    bk: int | None
    records: tuple[Record, ...]

@dataclass(frozen=True)
class Alert:
    ev: int; a: int; b: int; s: int; t: int; h: int; q: int; f: int

@dataclass(frozen=True)
class Status:
    st: str; fw: str | None; b: int | None; bk: int | None; rssi: int | None; bat: int | None


# ---------------------------------------------------------------- utilidades
def parse_topic(topic: str) -> tuple[str, str]:
    m = TOPIC_RE.match(topic)
    if not m:
        raise ProtocolError(f"tópico fuera del contrato: {topic!r}")
    return m.group(1), m.group(2)


def _int(d: dict, key: str, lo: int, hi: int | None = None, *, required: bool = True, default=None):
    if key not in d:
        if required:
            raise ProtocolError(f"falta '{key}'")
        return default
    v = d[key]
    if isinstance(v, bool) or not isinstance(v, int):
        raise ProtocolError(f"'{key}' debe ser entero")
    if v < lo or (hi is not None and v > hi):
        raise ProtocolError(f"'{key}'={v} fuera de rango [{lo},{hi}]")
    return v


def _load(payload: bytes) -> dict:
    if len(payload) > 4096:
        raise ProtocolError("payload > 4096 B")
    try:
        doc = json.loads(payload)
    except (UnicodeDecodeError, json.JSONDecodeError) as e:
        raise ProtocolError(f"JSON inválido: {e}") from None
    if not isinstance(doc, dict):
        raise ProtocolError("el payload debe ser un objeto JSON")
    if doc.get("v") != 1 or isinstance(doc.get("v"), bool):
        raise ProtocolError(f"versión de protocolo no soportada: {doc.get('v')!r}")
    return doc


def _record(d) -> Record:
    if not isinstance(d, dict):
        raise ProtocolError("registro no es objeto")
    return Record(
        b=_int(d, "b", 1), s=_int(d, "s", 0), u=_int(d, "u", 0), t=_int(d, "t", 0),
        h=_int(d, "h", 0, 3000), p=_int(d, "p", 0, 3000), rr=_int(d, "rr", 0, 65535), cv=_int(d, "cv", 0, 1000),
        e=_int(d, "e", 0, 65535), q=_int(d, "q", 0, 100), f=_int(d, "f", 0, 65535))


def decode(kind: str, payload: bytes) -> Batch | Alert | Status:
    doc = _load(payload)
    if kind in ("tele", "sync"):
        r = doc.get("r")
        if not isinstance(r, list) or not 1 <= len(r) <= 16:
            raise ProtocolError("'r' debe ser lista de 1..16 registros")
        recs = tuple(_record(x) for x in r)
        return Batch(bk=_int(doc, "bk", 0, required=False), records=recs)
    if kind == "alert":
        a = _int(doc, "a", 1, 112)
        return Alert(ev=_int(doc, "ev", 1, 2), a=a, b=_int(doc, "b", 1), s=_int(doc, "s", 0), t=_int(doc, "t", 0),
                     h=_int(doc, "h", 0, 3000), q=_int(doc, "q", 0, 100), f=_int(doc, "f", 0, 65535))
    if kind == "status":
        st = doc.get("st")
        if st not in ("online", "offline"):
            raise ProtocolError("'st' debe ser online|offline")
        fw = doc.get("fw")
        if fw is not None and (not isinstance(fw, str) or len(fw) > 16):
            raise ProtocolError("'fw' inválido")
        return Status(st=st, fw=fw, b=_int(doc, "b", 1, required=False), bk=_int(doc, "bk", 0, required=False),
                      rssi=_int(doc, "rssi", -120, 0, required=False), bat=_int(doc, "bat", 0, 5000, required=False))
    raise ProtocolError(f"tipo no consumible: {kind}")


def resolve_ts(t: int, flags: int, received_at: datetime,
               max_future: timedelta = timedelta(days=1)) -> tuple[datetime, bool]:
    """Hora efectiva del registro. (ts, ts_valid). Si el RTC no es confiable se usa la hora de recepción."""
    if flags & F_TIME_VALID and t > 0:
        try:
            ts = datetime.fromtimestamp(t, tz=timezone.utc)
        except (OverflowError, OSError, ValueError):
            return received_at, False
        if EPOCH_MIN <= ts <= received_at + max_future:
            return ts, True
    return received_at, False
