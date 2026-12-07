"""Utilidades para pruebas de integración contra el stack levantado (solo biblioteca estándar)."""
import json, os, random, subprocess, time, urllib.error, urllib.request

BASE = os.environ.get("BIENSA_API", "http://127.0.0.1:8000")
COMPOSE = os.environ.get("BIENSA_COMPOSE", "docker compose -f ../biensa-fase4/docker-compose.yml").split()
DEVICE = os.environ.get("E2E_DEVICE", "BIENSA-0001")      # usa un equipo DEDICADO a pruebas (p. ej. BIENSA-9020), no uno que uses a mano


def env(name: str) -> str:
    v = os.environ.get(name)
    if not v:
        raise unittest_skip(f"falta la variable {name}")
    return v


def unittest_skip(msg):
    import unittest
    return unittest.SkipTest(msg)


def call(method: str, path: str, token: str | None = None, body=None):
    """-> (status, json|texto). No lanza por 4xx/5xx."""
    req = urllib.request.Request(BASE + path, method=method, data=json.dumps(body).encode() if body is not None else None)
    if body is not None: req.add_header("Content-Type", "application/json")
    if token: req.add_header("Authorization", f"Bearer {token}")
    try:
        with urllib.request.urlopen(req, timeout=15) as r:
            raw = r.read().decode() or "null"; return r.status, json.loads(raw)
    except urllib.error.HTTPError as e:
        raw = e.read().decode()
        if e.code == 405:                                           # diagnóstico: qué métodos SÍ acepta esa ruta
            return 405, {"detail": f"405 en {method} {path}; la ruta acepta: {e.headers.get('Allow')}"}
        try: return e.code, json.loads(raw)
        except ValueError: return e.code, raw


def login(user: str, pw: str) -> str:
    s, d = call("POST", "/auth/login", body={"username": user, "password": pw})
    assert s == 200, f"login {user}: {s} {d}"
    return d["access_token"]


def cedula() -> str:
    """Cédula ecuatoriana válida y aleatoria (provincia 01-24, 3.er dígito < 6)."""
    p = f"{random.randint(1, 24):02d}{random.randint(0, 5)}{random.randint(0, 999999):06d}"
    t = 0
    for i, ch in enumerate(p):
        d = int(ch) * (2 if i % 2 == 0 else 1); t += d - 9 if d > 9 else d
    return p + str((10 - t % 10) % 10)


def create_subject(token: str, community: str) -> str:
    s, d = call("POST", "/subjects", token, {"full_name": f"Prueba Integracion {random.randint(1000, 9999)}", "id_type": "cedula", "national_id": cedula(),
                "sex": "F", "age_band": "40-49", "community_code": community, "consent_version": "test", "consent_data_processing": True})
    assert s == 201, f"alta de sujeto: {s} {d}"
    return d["subject_code"]


def create_patient(promotor_token: str, code: str) -> str:
    """Crea el acceso y completa el cambio obligatorio. Devuelve (token_con_cambio_pendiente, token_final)."""
    s, d = call("POST", f"/subjects/{code}/user", promotor_token, {})
    assert s == 201, f"alta de paciente: {s} {d}"
    temp = login(d["username"], d["temp_password"])
    new_pw = f"Prueba-E2E-{random.randint(100000, 999999)}"
    s2, d2 = call("POST", "/auth/change-password", temp, {"current_password": d["temp_password"], "new_password": new_pw})
    assert s2 == 200, f"cambio de contraseña: {s2} {d2}"
    return temp, d2["access_token"]


def psql(role: str, sql: str) -> tuple[int, str]:
    """Ejecuta SQL DENTRO del contenedor db con el rol dado (en la imagen oficial, localhost es 'trust': aplican los PRIVILEGIOS del rol)."""
    p = subprocess.run([*COMPOSE, "exec", "-T", "db", "psql", "-h", "127.0.0.1", "-U", role, "-d", "biensa", "-At", "-v", "ON_ERROR_STOP=1", "-c", sql],
                       capture_output=True, text=True, timeout=60)
    return p.returncode, (p.stdout + p.stderr).strip()


def free_device(token: str, device: str = DEVICE) -> str:
    """Deja el equipo libre. -> 'free' | 'released' | 'blocked'.
    'blocked' = no es visible para este promotor: está asignado a un participante FUERA de su alcance (p. ej. uno creado a mano)."""
    s, rows = call("GET", "/devices", token)
    assert s == 200, f"GET /devices: {s} {rows}"
    row = next((r for r in rows if r["device_id"] == device), None)
    if row is None:
        return "blocked"
    if row["subject_code"]:
        call("DELETE", f"/subjects/{row['subject_code']}/assignment", token)
        return "released"
    return "free"


def run_sim(boot: int | None = None) -> bool:
    """Ejecuta el simulador (E2E_SIM_CMD con {boot} y {device}). False si no está configurado."""
    tpl = os.environ.get("E2E_SIM_CMD")
    if not tpl:
        return False
    cmd = tpl.replace("{boot}", str(boot or int(time.time()))).replace("{device}", DEVICE)
    r = subprocess.run(cmd, shell=True, capture_output=True, text=True, timeout=180)
    assert r.returncode == 0, f"simulador falló: {r.stderr[-400:]}"
    return True
