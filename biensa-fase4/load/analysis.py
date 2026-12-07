"""Análisis PURO de la prueba de carga (sin red ni Docker): latencias, pérdidas y veredicto."""
from __future__ import annotations
import math

Key = tuple[str, int, int]            # (device_id, boot_id, seq)


def percentiles(values: list[float], ps=(50, 95, 99)) -> dict[str, float | None]:
    """Percentil por rango más cercano (determinista, sin interpolar)."""
    if not values:
        return {f"p{p}": None for p in ps}
    v = sorted(values)
    return {f"p{p}": v[max(0, math.ceil(p / 100 * len(v)) - 1)] for p in ps}


def latencies_ms(published: dict[Key, tuple[float, bool]], arrivals: dict[Key, float]) -> list[float]:
    """Latencia publicación -> pantalla (ms), SOLO de registros enviados en vivo (los reenviados tras un corte miden el corte, no el sistema)."""
    return [max((arrivals[k] - t) * 1000.0, 0.0) for k, (t, live) in published.items() if live and k in arrivals]


def unseen_live(published: dict[Key, tuple[float, bool]], arrivals: dict[Key, float]) -> list[tuple[Key, float]]:
    """Registros enviados en vivo que el oyente WebSocket NO vio (pueden estar a salvo en la BD: eso lo mide missing_keys)."""
    return sorted(((k, t) for k, (t, live) in published.items() if live and k not in arrivals), key=lambda x: x[1])


def split_by_windows(unseen: list[tuple[Key, float]], windows: list[tuple[float, float]], pad_before: float = 2.0, pad_after: float = 10.0):
    """-> (explicados, inexplicados). Explicado = publicado dentro de una ventana de caos (reinicio de BD/broker) con holgura."""
    exp, unexp = [], []
    for item in unseen:
        t = item[1]
        (exp if any(a - pad_before <= t <= b + pad_after for a, b in windows) else unexp).append(item)
    return exp, unexp


def histogram(unseen: list[tuple[Key, float]], start: float, bucket_s: int = 5) -> dict[int, int]:
    """Cuántos no vistos por cubo de tiempo (segundos desde el inicio): permite ver DÓNDE se concentran (¿reinicio de BD o de broker?)."""
    h: dict[int, int] = {}
    for _, t in unseen:
        b = int((t - start) // bucket_s) * bucket_s
        h[b] = h.get(b, 0) + 1
    return dict(sorted(h.items()))


def missing_keys(expected: set[Key], stored: set[Key]) -> list[Key]:
    return sorted(expected - stored)


def parse_seq_rows(out: str) -> set[Key]:
    """Salida de psql -At con filas `device|boot|1,2,3` -> conjunto de claves."""
    keys: set[Key] = set()
    for line in out.splitlines():
        if line.count("|") != 2:
            continue
        dev, boot, seqs = line.split("|")
        keys.update((dev, int(boot), int(s)) for s in seqs.split(",") if s != "")
    return keys


def verdict(*, expected: int, missing: int, rejects: int, live_sent: int, live_seen: int, p95_ms: float | None, max_p95_ms: float,
            min_coverage: float = 0.99, unexplained_unseen: int = 0) -> dict:
    """Criterios: 0 pérdidas EN BD, 0 rechazos, latencia p95 bajo el umbral, cobertura del oyente ≥ min_coverage (0.99 sin caos; 0.95 con caos) y
    0 registros no vistos FUERA de las ventanas de caos (los de dentro son la degradación esperable del tiempo real durante un reinicio)."""
    coverage = (live_seen / live_sent) if live_sent else 0.0
    checks = {
        "sin_perdidas": missing == 0,
        "sin_rechazos_de_ingesta": rejects == 0,
        "latencia_p95_ok": p95_ms is not None and p95_ms <= max_p95_ms,
        "cobertura_del_oyente_ok": coverage >= min_coverage,
        "sin_no_vistos_fuera_del_caos": unexplained_unseen == 0,
    }
    return {"expected": expected, "missing": missing, "rejects": rejects, "live_sent": live_sent, "live_seen": live_seen,
            "listener_coverage": round(coverage, 4), "unexplained_unseen": unexplained_unseen, "p95_ms": p95_ms, "checks": checks, "passed": all(checks.values())}
