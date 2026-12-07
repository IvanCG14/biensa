#!/usr/bin/env python3
"""Prueba de carga y resiliencia de Biensa (15–20 dispositivos simulados a 1 Hz).

  1) Provisiona dispositivos de prueba (una vez):   biensa-broker/scripts/add-devices.sh --range 9001 9020
  2) Ejecuta (desde biensa-fase4/load):
       export LOAD_PROMOTOR_PASSWORD=...            # promotor de prueba (el de cli_seed) con permiso de supresión si usas --cleanup
       python load_test.py --devices 15 --seconds 180 --restart-db-at 60 --restart-broker-at 110 --cleanup

Mide: latencia publicación -> pantalla (WebSocket) por registro enviado en vivo, y verifica en PostgreSQL que NO se perdió ni duplicó
ningún registro (clave (device, boot, seq)) tras reiniciar la BD y el broker. Reutiliza `Device` de sim_device.py (validado en la Fase 2).
Dispositivos de prueba: BIENSA-9001..90NN (no interfieren con los reales)."""
from __future__ import annotations
import argparse, json, os, random, subprocess, sys, threading, time, urllib.error, urllib.request
from pathlib import Path
from analysis import histogram, latencies_ms, missing_keys, parse_seq_rows, percentiles, split_by_windows, unseen_live, verdict

HERE = Path(__file__).resolve().parent


def api(base: str, method: str, path: str, token: str | None = None, body=None):
    req = urllib.request.Request(base + path, method=method, data=json.dumps(body).encode() if body is not None else None)
    if body is not None: req.add_header("Content-Type", "application/json")
    if token: req.add_header("Authorization", f"Bearer {token}")
    try:
        with urllib.request.urlopen(req, timeout=20) as r:
            return r.status, json.loads(r.read().decode() or "null")
    except urllib.error.HTTPError as e:
        try: return e.code, json.loads(e.read().decode())
        except ValueError: return e.code, None


def cedula() -> str:
    p = f"{random.randint(1, 24):02d}{random.randint(0, 5)}{random.randint(0, 999999):06d}"
    t = sum((d - 9 if d > 9 else d) for d in (int(c) * (2 if i % 2 == 0 else 1) for i, c in enumerate(p)))
    return p + str((10 - t % 10) % 10)


def sh(cmd: list[str], timeout=120) -> subprocess.CompletedProcess:
    return subprocess.run(cmd, capture_output=True, text=True, timeout=timeout)


def db(compose: list[str], sql: str) -> str:
    r = sh([*compose, "exec", "-T", "db", "psql", "-U", "biensa_owner", "-d", "biensa", "-At", "-c", sql])
    if r.returncode != 0:
        raise RuntimeError(f"psql falló: {r.stderr.strip()[:300]}")
    return r.stdout


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--devices", type=int, default=15); ap.add_argument("--seconds", type=int, default=180)
    ap.add_argument("--api", default="http://127.0.0.1:8000"); ap.add_argument("--community", default=os.environ.get("LOAD_COMMUNITY", "E2E-01"))
    ap.add_argument("--mqtt-host", default="127.0.0.1"); ap.add_argument("--mqtt-port", type=int, default=8883)
    ap.add_argument("--tools-dir", default=str(HERE / "../../biensa-broker/tools")); ap.add_argument("--ca", default=str(HERE / "../../biensa-broker/mosquitto/certs/ca.crt"))
    ap.add_argument("--cred-file", default=str(HERE / "../../biensa-broker/secrets/credentials.txt"))
    ap.add_argument("--compose", default=f"docker compose -f {HERE / '../docker-compose.yml'}", help="comando compose del stack Fase 3+4 (servicio db)")
    ap.add_argument("--broker-container", default="biensa-mosquitto")
    ap.add_argument("--restart-db-at", type=int, default=None, help="segundo en que se reinicia PostgreSQL"); ap.add_argument("--restart-broker-at", type=int, default=None)
    ap.add_argument("--expect-db-down-s", type=int, default=15, help="caída esperada de la BD (para advertir sobre la cola del broker)")
    ap.add_argument("--drain-s", type=int, default=60, help="espera máxima de convergencia tras terminar de publicar")
    ap.add_argument("--chaos-pad-s", type=float, default=10, help="holgura tras cada reinicio para considerar 'explicado' un no visto en vivo")
    ap.add_argument("--max-p95-ms", type=float, default=3000); ap.add_argument("--cleanup", action="store_true", help="suprime (LOPDP) los participantes creados")
    ap.add_argument("--out", default=str(HERE / "results")); a = ap.parse_args()

    compose = a.compose.split()
    out = Path(a.out); out.mkdir(parents=True, exist_ok=True)
    ids = [f"BIENSA-{9000 + i:04d}" for i in range(1, a.devices + 1)]
    pw = os.environ.get("LOAD_PROMOTOR_PASSWORD") or sys.exit("define LOAD_PROMOTOR_PASSWORD")
    user = os.environ.get("LOAD_PROMOTOR_USER", "e2e.promotor")

    # --- preflight: credenciales de los dispositivos de prueba ---
    creds = dict(l.split()[:2] for l in open(a.cred_file) if l.strip())
    absent = [i for i in ids if i not in creds]
    if absent:
        sys.exit(f"Faltan credenciales de {len(absent)} dispositivo(s) ({absent[0]}…). Provisiónalos SIN tocar al backend:\n"
                 f"  biensa-broker/scripts/add-devices.sh --range 9001 {9000 + a.devices}")
    risk_s = 1000 / a.devices
    print(f"[aviso] max_queued_messages=1000 del broker: con {a.devices} equipos a 1 Hz, una caída del backend/BD de más de ~{risk_s:.0f} s "
          f"hace que el broker DESCARTE mensajes. Caída esperada en esta corrida: {a.expect_db_down_s} s" + (" -> RIESGO" if a.expect_db_down_s >= risk_s else " -> ok"))

    sys.path.insert(0, a.tools_dir)
    import sim_device                                       # noqa: E402  (Device validado en la Fase 2)

    boot = int(time.time())
    def ns(user_id, seed): return argparse.Namespace(host=a.mqtt_host, port=a.mqtt_port, tls=True, ca=a.ca, user=user_id, password=None, cred_file=a.cred_file,
                                                    boot=boot, seed=seed, t0=None, speed=1.0, tachy_from=None, tachy_to=0, emg_from=None, emg_to=0)
    devs = {i: sim_device.Device(ns(i, 1000 + n)) for n, i in enumerate(ids)}

    # --- 1) registrar equipos (primer mensaje) y esperar a que existan en la BD ---
    for d in devs.values(): d.connect(); d.publish_status_online()
    _, tok = api(a.api, "POST", "/auth/login", None, {"username": user, "password": pw}); token = tok["access_token"]
    t0 = time.time()
    while time.time() - t0 < 30:
        s, rows = api(a.api, "GET", "/devices?available=true", token)
        if s == 200 and set(ids) <= {r["device_id"] for r in rows}: break
        time.sleep(1)
    else: sys.exit("los equipos de prueba no aparecieron en /devices (¿ingesta o credenciales?)")

    # --- 2) participantes + asignación (para que el WS entregue sus eventos) ---
    codes: dict[str, str] = {}
    for i in ids:
        s, d = api(a.api, "POST", "/subjects", token, {"full_name": f"CARGA {i}", "id_type": "cedula", "national_id": cedula(), "community_code": a.community,
                                                         "consent_version": "load-test", "consent_data_processing": True})
        assert s == 201, f"alta falló: {s} {d}"; codes[i] = d["subject_code"]
        s, d = api(a.api, "POST", f"/subjects/{codes[i]}/assignment", token, {"device_id": i}); assert s == 201, f"asignación falló: {s} {d}"
    (out / "state.json").write_text(json.dumps({"boot": boot, "codes": codes}))

    # --- 3) oyente WS (Node) ---
    arr_file = out / "arrivals.jsonl"
    ws_url = a.api.replace("http", "ws", 1) + "/ws"
    ready = Path(str(arr_file) + ".ready"); ready.unlink(missing_ok=True)
    listener = subprocess.Popen(["node", str(HERE / "ws_listener.mjs"), "--ws", ws_url, "--token", token, "--subjects", ",".join(codes.values()),
                                 "--out", str(arr_file), "--seconds", str(a.seconds + a.drain_s + 20)], stdout=subprocess.PIPE, text=True)
    t_wait = time.time()                                    # esperar a que el servidor CONFIRME las suscripciones: si no, se pierden los primeros registros
    while not ready.exists():
        if listener.poll() is not None or time.time() - t_wait > 30: sys.exit("el oyente WebSocket no confirmó las suscripciones (¿token, WS o node >= 22?)")
        time.sleep(0.2)

    # --- 4) generadores: 1 hilo por equipo, agenda ABSOLUTA (sin deriva) ---
    published: dict[tuple[str, int, int], tuple[float, bool]] = {}
    lock = threading.Lock()
    start = time.time() + 1

    def gen(i: str):
        d = devs[i]
        for n in range(a.seconds):
            time.sleep(max(start + n - time.time(), 0))
            r = d.rec(); key = (i, boot, r["s"]); t_pub = time.time(); live = False
            try:
                if d.c.is_connected():
                    before = d.st["live"]
                    d.send_live(r); live = d.st["live"] > before       # send_live guarda en "flash" si no hubo PUBACK
                else:
                    d.store(r)                                          # sin enlace: Store & Forward, como el firmware
                if d.flash and d.c.is_connected(): d.sync_all(interleave_live=False)
            except Exception:                                           # corte a mitad de envío: el registro se conserva para /sync
                if r["s"] not in {x["s"] for x in d.flash}: d.store(r)
            with lock: published[key] = (t_pub, live)
        # vaciar lo pendiente tras el último registro
        t_end = time.time()
        while d.flash and time.time() - t_end < a.drain_s:
            try:
                if d.c.is_connected(): d.sync_all(interleave_live=False)
            except Exception: pass
            time.sleep(1)

    events: list[str] = []
    windows: list[tuple[float, float]] = []                    # (inicio, fin) de cada reinicio, en epoch
    def chaos():
        for at, label, cmd in sorted([(x, l, c) for x, l, c in [(a.restart_db_at, "reinicio de PostgreSQL", [*compose, "restart", "db"]),
                                                              (a.restart_broker_at, "reinicio del broker", ["docker", "restart", a.broker_container])] if x is not None]):
            time.sleep(max(start + at - time.time(), 0)); t = time.time(); r = sh(cmd, 180)
            windows.append((t, time.time())); events.append(f"{label} en t+{at}s (duró {time.time() - t:.1f}s, rc={r.returncode})"); print("[caos]", events[-1])

    threads = [threading.Thread(target=gen, args=(i,), daemon=True) for i in ids] + [threading.Thread(target=chaos, daemon=True)]
    for t in threads: t.start()
    for t in threads: t.join()

    # --- 5) convergencia: esperar a que la BD tenga TODO lo publicado ---
    expected = set(published)
    sql = ("SELECT device_id||'|'||boot_id||'|'||string_agg(seq::text, ',' ORDER BY seq) FROM clinical.measurement "
           f"WHERE boot_id={boot} AND device_id = ANY(ARRAY[{','.join(repr(i) for i in ids)}]) GROUP BY device_id, boot_id")
    t_conv = time.time(); stored: set = set()
    while True:
        try: stored = parse_seq_rows(db(compose, sql))
        except RuntimeError as e: print("[aviso]", e)
        miss = missing_keys(expected, stored)
        if not miss or time.time() - t_conv > a.drain_s: break
        time.sleep(5)
    converge_s = time.time() - t_conv
    rejects = int(db(compose, "SELECT count(*) FROM ops.ingest_reject WHERE topic LIKE 'biensa/v1/BIENSA-9%' AND received_at > now() - interval '1 hour'").strip() or 0)

    # --- 6) latencias y veredicto ---
    listener.terminate(); time.sleep(1)
    arrivals: dict = {}
    for line in arr_file.read_text().splitlines():
        try: j = json.loads(line); arrivals.setdefault((j["dev"], j["b"], j["s"]), j["t"])
        except ValueError: pass
    lat = latencies_ms(published, arrivals); pct = percentiles(lat)
    live_sent = sum(1 for _, (_, lv) in published.items() if lv); live_seen = sum(1 for k, (_, lv) in published.items() if lv and k in arrivals)
    unseen = unseen_live(published, arrivals)
    explained, unexplained = split_by_windows(unseen, [(start, start + 4.0)] + windows, pad_after=a.chaos_pad_s)
    v = verdict(expected=len(expected), missing=len(miss), rejects=rejects, live_sent=live_sent, live_seen=live_seen, p95_ms=pct["p95"], max_p95_ms=a.max_p95_ms,
                min_coverage=0.95 if windows else 0.99, unexplained_unseen=len(unexplained))
    report = {"devices": a.devices, "seconds": a.seconds, "events": events, "converge_s": round(converge_s, 1), "latency_ms": pct, "missing_sample": [list(k) for k in miss[:10]],
              "unseen_live": {"total": len(unseen), "inside_chaos_windows": len(explained), "outside": len(unexplained), "by_5s_bucket_from_start": histogram(unseen, start),
                              "chaos_windows_from_start_s": [[round(x - start, 1), round(y - start, 1)] for x, y in windows]}, **v}
    (out / "report.json").write_text(json.dumps(report, indent=2, default=str)); print(json.dumps(report, indent=2, default=str))

    # --- 7) limpieza por la vía real de supresión LOPDP ---
    if a.cleanup:
        ok = 0
        for i, code in codes.items():
            s, _ = api(a.api, "DELETE", f"/subjects/{code}/identity", token, {"reason": "limpieza de prueba de carga", "confirm_code": code, "password": pw}); ok += s == 200
        print(f"[limpieza] {ok}/{len(codes)} participantes suprimidos (las mediciones de prueba quedan anonimizadas; ver TESTING.md para purgarlas)")
    sys.exit(0 if v["passed"] else 1)


if __name__ == "__main__":
    main()
