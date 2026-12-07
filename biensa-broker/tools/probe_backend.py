#!/usr/bin/env python3
"""
Sonda de backend (stand-in del consumidor de la Fase 3): se suscribe como 'backend', valida cada payload contra el
JSON Schema, deduplica por (dispositivo, boot_id, seq), detecta huecos y resume.

  ./probe_backend.py --port 1883 --seconds 30 --expect 100 --json
Sale con código 0 solo si: 0 errores de esquema, 0 huecos y (si se da --expect) registros únicos == expect.
"""
import argparse, json, ssl, sys, threading, time
from collections import defaultdict
import paho.mqtt.client as mqtt
from jsonschema import Draft202012Validator

KINDS = {"tele": "batch", "sync": "batch", "alert": "alert", "status": "status"}


def load_password(user, cred_file):
    for line in open(cred_file):
        u, p = line.split()
        if u == user:
            return p
    return ""


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--host", default="127.0.0.1"); ap.add_argument("--port", type=int, default=1883)
    ap.add_argument("--tls", action="store_true"); ap.add_argument("--ca", default="mosquitto/certs/ca.crt")
    ap.add_argument("--user", default="backend"); ap.add_argument("--password", default=None)
    ap.add_argument("--cred-file", default="secrets/credentials.txt")
    ap.add_argument("--schema", default="schema/biensa-payload.schema.json")
    ap.add_argument("--seconds", type=float, default=30); ap.add_argument("--expect", type=int, default=None)
    ap.add_argument("--idle-exit", type=float, default=3.0, help="termina si no llega nada tras recibir --expect registros")
    ap.add_argument("--json", action="store_true")
    a = ap.parse_args()

    schema = json.load(open(a.schema))
    validators = {k: Draft202012Validator({"$ref": "#/$defs/" + v, "$defs": schema["$defs"]}) for k, v in KINDS.items()}

    seen = {}                                    # (dev,b,s) -> {"via": ..., "rec": ...}
    dups = 0; schema_errs = []; sizes = defaultdict(list)
    alerts = []; status = {}; bk_seen = []; order = []
    lock = threading.Lock(); last_rx = [time.time()]; unique_ready = threading.Event()
    sub_rc = {}

    c = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2, client_id="backend", protocol=mqtt.MQTTv311)
    c.username_pw_set(a.user, a.password or load_password(a.user, a.cred_file))
    if a.tls:
        c.tls_set(ca_certs=a.ca, tls_version=ssl.PROTOCOL_TLS_CLIENT)

    def on_connect(cl, ud, flags, rc, props):
        if rc != 0:
            print(f"[probe] conexión rechazada rc={rc}", file=sys.stderr); return
        for k in KINDS:
            cl.subscribe(f"biensa/v1/+/{k}", qos=1)

    def on_subscribe(cl, ud, mid, rcs, props):
        sub_rc[mid] = [getattr(r, "value", r) for r in rcs]

    def on_message(cl, ud, msg):
        nonlocal dups
        parts = msg.topic.split("/")
        dev, kind = parts[2], parts[3]
        with lock:
            last_rx[0] = time.time()
            sizes[kind].append(len(msg.payload))
            try:
                doc = json.loads(msg.payload)
            except Exception as e:
                schema_errs.append((msg.topic, f"JSON inválido: {e}")); return
            errs = [e.message for e in validators[kind].iter_errors(doc)]
            if errs:
                schema_errs.append((msg.topic, errs[0])); return
            if kind in ("tele", "sync"):
                if "bk" in doc: bk_seen.append(doc["bk"])
                for r in doc["r"]:
                    key = (dev, r["b"], r["s"])
                    if key in seen: dups += 1
                    else:
                        seen[key] = {"via": kind, "rec": r}; order.append(key)
                if a.expect is not None and len(seen) >= a.expect:
                    unique_ready.set()
            elif kind == "alert":
                alerts.append({"dev": dev, **{k: doc[k] for k in ("ev", "a", "s")}})
            elif kind == "status":
                status[dev] = {"retain": bool(msg.retain), "st": doc["st"], **{k: v for k, v in doc.items() if k in ("bk", "b")}}

    c.on_connect, c.on_message, c.on_subscribe = on_connect, on_message, on_subscribe
    c.connect(a.host, a.port, keepalive=30); c.loop_start()

    t0 = time.time()
    while time.time() - t0 < a.seconds:
        if a.expect is not None and unique_ready.is_set() and time.time() - last_rx[0] > a.idle_exit:
            break
        time.sleep(0.1)
    c.disconnect(); c.loop_stop()

    # huecos por (dispositivo, boot)
    gaps = {}; per = defaultdict(list)
    for dev, b, s in seen: per[(dev, b)].append(s)
    for (dev, b), ss in per.items():
        ss.sort(); missing = sorted(set(range(ss[0], ss[-1] + 1)) - set(ss))
        if missing: gaps[f"{dev}/boot{b}"] = missing[:20]
    # orden de llegada: cuántos registros 'sync' llegaron DESPUÉS de uno 'live' con seq mayor (reordenamiento esperado)
    via = defaultdict(int)
    for k in seen: via[seen[k]["via"]] += 1
    flags_art = sum(1 for v in seen.values() if v["rec"]["f"] & 1)
    stored = sum(1 for v in seen.values() if v["rec"]["f"] & 512)
    summary = {
        "devices": sorted({k[0] for k in seen}),
        "unique_records": len(seen), "via_tele": via["tele"], "via_sync": via["sync"], "duplicates_dropped": dups,
        "records_flag_artifact_emg": flags_art, "records_flag_stored_offline": stored,
        "gaps": gaps, "schema_errors": schema_errs[:5], "schema_error_count": len(schema_errs),
        "alerts": alerts, "status": status, "bk_progression": bk_seen,
        "payload_bytes": {k: {"n": len(v), "max": max(v), "avg": round(sum(v) / len(v))} for k, v in sizes.items()},
        "subscribe_reason_codes": list(sub_rc.values()),
    }
    ok = not schema_errs and not gaps and (a.expect is None or len(seen) == a.expect)
    summary["PASS"] = ok
    print(json.dumps(summary, indent=None if a.json else 2))
    sys.exit(0 if ok else 1)


if __name__ == "__main__":
    main()
