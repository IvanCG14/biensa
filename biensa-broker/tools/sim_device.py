#!/usr/bin/env python3
"""
Simulador de dispositivo Biensa (reproduce la lógica de connectivity.cpp / Store & Forward).

  live     publica N registros en vivo (QoS1, espera PUBACK)
  outage   en vivo -> corte de enlace (se guardan en "flash") -> reconexión -> sync en ráfagas de 8 + vivo intercalado
  lwt      publica 'online' retenido y muere sin DISCONNECT -> el broker debe publicar el testamento 'offline'
  acltest  verifica aislamiento: no puede suscribirse a otros, ni escribir en otros, y el client_id queda forzado

Ejemplo (banco sin TLS):  ./sim_device.py --port 1883 --user BIENSA-0001 outage --live-s 20 --offline-s 60 --tail-s 10 --dup
Ejemplo (TLS):            ./sim_device.py --port 8883 --tls --ca ../mosquitto/certs/ca.crt --user BIENSA-0001 live --count 10
"""
import argparse, json, os, random, ssl, sys, threading, time
import paho.mqtt.client as mqtt

F_ART, F_LEAD, F_WARM, F_HIGH, F_LOW, F_IRR, F_STORED, F_TIME = 1, 2, 4, 16, 32, 64, 512, 1024
ALERT_MASK = F_HIGH | F_LOW | F_IRR
BATCH = 8
RENOTIFY_S = 60


def load_password(user, cred_file):
    try:
        for line in open(cred_file):
            u, p = line.split()
            if u == user:
                return p
    except OSError:
        pass
    return None


class Device:
    def __init__(self, a, user=None, client_id=None):
        self.a = a
        self.dev = user or a.user
        self.base = f"biensa/v1/{self.dev}"
        self.pw = a.password or load_password(self.dev, a.cred_file) or ""
        self.client_id = client_id or self.dev
        self.rng = random.Random(a.seed)
        self.s = 0
        self.boot = a.boot
        self.t0 = a.t0 or int(time.time())
        self.flash = []                         # "Store & Forward": registros pendientes
        self.prev_alert, self.last_alert_s = 0, -1e9
        self.st = dict(live=0, stored=0, synced=0, alerts=0, batches=0, dup_batches=0, tele_msgs=0)
        self.c, self.up, self.down = None, threading.Event(), threading.Event()

    # ---- conexión ---------------------------------------------------------------
    def connect(self, lwt=True):
        c = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2, client_id=self.client_id, protocol=mqtt.MQTTv311)
        c.username_pw_set(self.dev, self.pw)
        if self.a.tls:
            c.tls_set(ca_certs=self.a.ca, tls_version=ssl.PROTOCOL_TLS_CLIENT)
        if lwt:
            c.will_set(f"{self.base}/status", '{"v":1,"st":"offline"}', qos=1, retain=True)
        self.up.clear(); self.down.clear()
        self.rc = None

        def on_connect(cl, ud, flags, rc, props):
            self.rc = rc
            if rc == 0:
                self.up.set()
            else:
                self.up.set()                   # desbloquea para informar el fallo

        def on_disconnect(cl, ud, flags, rc, props):
            self.down.set()

        c.on_connect, c.on_disconnect = on_connect, on_disconnect
        c.connect(self.a.host, self.a.port, keepalive=30)
        c.loop_start()
        self.c = c
        if not self.up.wait(10) or self.rc != 0:
            raise SystemExit(f"[{self.dev}] conexión rechazada o sin respuesta (rc={self.rc})")
        return c

    def publish_status_online(self):
        st = {"v": 1, "st": "online", "fw": "sim", "b": self.boot, "bk": len(self.flash), "rssi": -60}
        self.c.publish(f"{self.base}/status", json.dumps(st, separators=(",", ":")), qos=1, retain=True).wait_for_publish(5)

    def drop_link(self):                        # equivalente a perder el Wi-Fi (desconexión limpia)
        self.c.disconnect(); self.c.loop_stop()

    # ---- generación de registros -------------------------------------------------------
    def rec(self):
        s = self.s; self.s += 1
        a = self.a
        tachy = a.tachy_from is not None and a.tachy_from <= s < a.tachy_to
        emg = a.emg_from is not None and a.emg_from <= s < a.emg_to
        hr = 1300 + self.rng.randint(-5, 5) if tachy else 720 + self.rng.randint(-6, 6)
        f = F_TIME | (F_HIGH if tachy else 0) | (F_ART if emg else 0)
        return {"b": self.boot, "s": s, "u": s + 10, "t": self.t0 + s, "h": hr, "p": hr + self.rng.randint(-3, 3),
                "rr": int(600000 / hr), "cv": 24 + self.rng.randint(0, 8), "e": 220 if emg else 6,
                "q": 50 if emg else 100, "f": f}

    @staticmethod
    def js(o):
        return json.dumps(o, separators=(",", ":"))

    # ---- lógica de firmware ---------------------------------------------------------------
    def send_live(self, r, link=True):
        if not link:
            self.store(r); return
        info = self.c.publish(f"{self.base}/tele", self.js({"v": 1, "r": [r]}), qos=1)
        if info.wait_for_publish(5) is False or not info.is_published():
            self.store(r)
        else:
            self.st["live"] += 1; self.st["tele_msgs"] += 1
        a = r["f"] & ALERT_MASK
        if a:
            rising = bool(a & ~self.prev_alert)
            if rising or r["s"] - self.last_alert_s >= RENOTIFY_S:
                al = {"v": 1, "ev": 1 if rising else 2, "a": a, "b": r["b"], "s": r["s"], "t": r["t"], "h": r["h"], "q": r["q"], "f": r["f"]}
                self.c.publish(f"{self.base}/alert", self.js(al), qos=1).wait_for_publish(5)
                self.last_alert_s = r["s"]; self.st["alerts"] += 1
        self.prev_alert = a

    def store(self, r):
        r = dict(r); r["f"] |= F_STORED
        self.flash.append(r); self.st["stored"] += 1

    def sync_all(self, interleave_live=True):
        first_batch = None
        while self.flash:
            chunk = self.flash[:BATCH]
            bk = len(self.flash) - len(chunk)
            payload = self.js({"v": 1, "bk": bk, "r": chunk})
            info = self.c.publish(f"{self.base}/sync", payload, qos=1)
            info.wait_for_publish(5)
            if not info.is_published():
                break                           # sin PUBACK: no se borra nada
            if first_batch is None:
                first_batch = payload
            del self.flash[:len(chunk)]
            self.st["synced"] += len(chunk); self.st["batches"] += 1
            if interleave_live:
                self.send_live(self.rec())
        return first_batch


def common(p):
    p.add_argument("--host", default="127.0.0.1"); p.add_argument("--port", type=int, default=8883)
    p.add_argument("--tls", action="store_true"); p.add_argument("--ca", default="mosquitto/certs/ca.crt")
    p.add_argument("--user", default="BIENSA-0001"); p.add_argument("--password", default=None)
    p.add_argument("--cred-file", default="secrets/credentials.txt")
    p.add_argument("--boot", type=int, default=1); p.add_argument("--seed", type=int, default=7)
    p.add_argument("--t0", type=int, default=None, help="epoch UTC del primer registro")
    p.add_argument("--speed", type=float, default=0, help="registros por segundo reales en fases vivas (0 = sin pausa)")
    p.add_argument("--tachy-from", type=int, default=None); p.add_argument("--tachy-to", type=int, default=0)
    p.add_argument("--emg-from", type=int, default=None); p.add_argument("--emg-to", type=int, default=0)


def pace(a):
    if a.speed > 0:
        time.sleep(1.0 / a.speed)


def cmd_live(a):
    d = Device(a); d.connect(); d.publish_status_online()
    for _ in range(a.count):
        d.send_live(d.rec()); pace(a)
    d.c.disconnect(); d.c.loop_stop()
    print(json.dumps({"device": d.dev, "sent_records": d.s, **d.st}))


def cmd_outage(a):
    d = Device(a); d.connect(); d.publish_status_online()
    for _ in range(a.live_s):
        d.send_live(d.rec()); pace(a)
    d.drop_link()
    for _ in range(a.offline_s):
        d.send_live(d.rec(), link=False)
    pending = len(d.flash)
    d.connect(); d.publish_status_online()      # reconexión: el 'status' ya informa el backlog (bk)
    first = d.sync_all()
    if a.dup and first:                         # reenvío del primer lote (p. ej. PUBACK perdido) -> el backend debe deduplicar
        d.c.publish(f"{d.base}/sync", first, qos=1).wait_for_publish(5); d.st["dup_batches"] += 1
    for _ in range(a.tail_s):
        d.send_live(d.rec()); pace(a)
    d.c.disconnect(); d.c.loop_stop()
    print(json.dumps({"device": d.dev, "generated_records": d.s, "backlog_at_reconnect": pending, "flash_left": len(d.flash), **d.st}))


def cmd_lwt(a):
    d = Device(a); d.connect(); d.publish_status_online()
    time.sleep(0.5)
    d.c.socket().close()                        # muerte abrupta: sin DISCONNECT
    time.sleep(0.5); d.c.loop_stop()
    print(json.dumps({"device": d.dev, "killed_without_disconnect": True}))


def cmd_acltest(a):
    """Aislamiento por ENTREGA real (en MQTT 3.1.1 Mosquitto responde SUBACK 'ok' aunque la ACL lo niegue; lo que cuenta es lo que llega)."""
    other = a.other
    d1 = Device(a); d1.connect(lwt=False)                       # BIENSA-0001
    d2 = Device(a, user=other); d2.connect(lwt=False)           # BIENSA-0002
    bk = Device(a, user="backend"); bk.connect(lwt=False)       # único lector legítimo
    got = {"d1": [], "d2": [], "bk": []}
    for k, dv in (("d1", d1), ("d2", d2), ("bk", bk)):
        dv.c.on_message = (lambda kk: lambda cl, ud, m: got[kk].append(m.topic))(k)
    own_cmd, oth_cmd = f"biensa/v1/{d1.dev}/cmd", f"biensa/v1/{other}/cmd"
    for flt in (f"biensa/v1/{other}/tele", "biensa/v1/+/tele", "biensa/v1/+/#", "#", own_cmd):
        d1.c.subscribe(flt, qos=1)                              # d1 intenta espiar a todos
    d2.c.subscribe(oth_cmd, qos=1)
    bk.c.subscribe("biensa/v1/+/tele", qos=1)
    time.sleep(1.0)

    d2.c.publish(f"biensa/v1/{other}/tele", d2.js({"v": 1, "r": [d2.rec()]}), qos=1).wait_for_publish(5)
    d2.c.publish(f"biensa/v1/{other}/status", '{"v":1,"st":"online"}', qos=1).wait_for_publish(5)
    d1.c.publish(f"biensa/v1/{other}/tele", d1.js({"v": 1, "r": [d1.rec()]}), qos=1).wait_for_publish(5)   # SUPLANTACIÓN
    d1.c.publish(f"biensa/v1/{d1.dev}/tele", d1.js({"v": 1, "r": [d1.rec()]}), qos=1).wait_for_publish(5)  # legítimo
    bk.c.publish(own_cmd, '{"v":1,"cmd":"ping"}', qos=1).wait_for_publish(5)                                # backend -> d1
    d2.c.publish(own_cmd, '{"v":1,"cmd":"x"}', qos=1).wait_for_publish(5)                                   # d2 no puede escribir cmd de d1
    time.sleep(1.5)

    res = {
        "d1_recibio_datos_de_otros(esperado [])": [t for t in got["d1"] if t != own_cmd],
        "d1_recibio_su_cmd_del_backend(esperado 1)": got["d1"].count(own_cmd),
        "d2_recibio_cmd_destinado_a_d1(esperado 0)": got["d2"].count(own_cmd),
        "backend_recibio_tele_legitima_de_d1(esperado 1)": got["bk"].count(f"biensa/v1/{d1.dev}/tele"),
        "backend_recibio_tele_de_d2_legitima(esperado 1)": got["bk"].count(f"biensa/v1/{other}/tele") - 1,   # menos la suplantación
        "backend_recibio_suplantacion_d1_como_d2(esperado: ver nota)": None,
    }
    # d2 publicó 1 tele legítima; si el broker dejó pasar la suplantación el backend vería 2 en el tópico de d2
    res["backend_recibio_suplantacion_d1_como_d2(esperado: ver nota)"] = got["bk"].count(f"biensa/v1/{other}/tele") > 1
    res["suplantacion_bloqueada"] = got["bk"].count(f"biensa/v1/{other}/tele") == 1

    # client_id forzado: una 2ª conexión con el mismo usuario y otro client_id desplaza a la 1ª
    d1.down.clear()
    d3 = Device(a, client_id="otro-id-falso"); d3.connect(lwt=False)
    res["client_id_forzado(takeover)"] = d1.down.wait(5)
    for dv in (d2, bk, d3):
        try: dv.c.disconnect(); dv.c.loop_stop()
        except Exception: pass
    del res["backend_recibio_tele_de_d2_legitima(esperado 1)"], res["backend_recibio_suplantacion_d1_como_d2(esperado: ver nota)"]
    print(json.dumps(res, indent=1, ensure_ascii=False))
    ok = (res["d1_recibio_datos_de_otros(esperado [])"] == [] and res["d1_recibio_su_cmd_del_backend(esperado 1)"] >= 1
          and res["d2_recibio_cmd_destinado_a_d1(esperado 0)"] == 0 and res["suplantacion_bloqueada"] and res["client_id_forzado(takeover)"])
    print("ACL PASS" if ok else "ACL FAIL"); sys.exit(0 if ok else 1)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    common(ap)
    sp = ap.add_subparsers(dest="cmd", required=True)
    p = sp.add_parser("live"); p.add_argument("--count", type=int, default=10); p.set_defaults(f=cmd_live)
    p = sp.add_parser("outage"); p.add_argument("--live-s", type=int, default=20); p.add_argument("--offline-s", type=int, default=60)
    p.add_argument("--tail-s", type=int, default=10); p.add_argument("--dup", action="store_true"); p.set_defaults(f=cmd_outage)
    p = sp.add_parser("lwt"); p.set_defaults(f=cmd_lwt)
    p = sp.add_parser("acltest"); p.add_argument("--other", default="BIENSA-0002"); p.set_defaults(f=cmd_acltest)
    a = ap.parse_args(); a.f(a)


if __name__ == "__main__":
    main()
