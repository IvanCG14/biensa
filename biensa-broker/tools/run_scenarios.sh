#!/usr/bin/env bash
# Batería de escenarios de la Fase 2 contra un broker YA en marcha. Ejecutar desde la raíz del proyecto:
#   tools/run_scenarios.sh tls     # 8883 con TLS (usa mosquitto/certs/ca.crt)
#   tools/run_scenarios.sh plain   # 1883 sin TLS (solo banco de pruebas, config dev)
# Requiere: python3 + paho-mqtt + jsonschema, y secrets/credentials.txt (scripts/gen-users.sh BIENSA-0001 BIENSA-0002)
set -u
MODE="${1:-tls}"
if [ "$MODE" = "tls" ]; then A="--port 8883 --tls --ca mosquitto/certs/ca.crt"; else A="--port 1883"; fi
TMP="$(mktemp -d -p . 2>/dev/null || mktemp -d)"; fails=0
trap 'rm -rf "$TMP"' EXIT
ok()   { echo "  PASS  $1"; }
bad()  { echo "  FAIL  $1"; fails=$((fails+1)); }
jget() { python3 -c "import json,sys; d=json.load(open('$1')); print($2)"; }

echo "[1/5] Vivo -> corte -> reconexión -> sync en ráfagas (+ reenvío duplicado)"
LIVE=20; OFF=60; TAIL=10; N=$((LIVE+OFF+TAIL+(OFF+7)/8))      # +1 registro vivo intercalado por cada ráfaga de 8
python3 tools/probe_backend.py $A --seconds 60 --expect $N --json > $TMP/outage.json 2>&1 & PP=$!; sleep 1.2
python3 tools/sim_device.py $A --boot 1 outage --live-s $LIVE --offline-s $OFF --tail-s $TAIL --dup > $TMP/outage.sim
wait $PP && ok "$N registros únicos, 0 huecos, 0 errores de esquema" || bad "outage (ver $TMP/outage.json)"
[ "$(jget $TMP/outage.json 'd["via_sync"]')" = "$OFF" ] && ok "$OFF registros llegaron por /sync (los almacenados offline)" || bad "via_sync != $OFF"
[ "$(jget $TMP/outage.json 'd["duplicates_dropped"]')" -ge 8 ] && ok "lote duplicado deduplicado por (dispositivo, boot, seq)" || bad "dedup"
[ "$(jget $TMP/outage.json 'd["records_flag_stored_offline"]')" = "$OFF" ] && ok "flag STORED_OFFLINE (bit9) en los $OFF registros" || bad "flag stored"

echo "[2/5] Alertas (flanco + re-aviso a 60 s) y flag de artefacto EMG"
python3 tools/probe_backend.py $A --seconds 60 --expect 150 --json > $TMP/alert.json 2>&1 & PP=$!; sleep 1.2
python3 tools/sim_device.py $A --boot 2 --tachy-from 20 --tachy-to 100 --emg-from 5 --emg-to 10 live --count 150 > /dev/null
wait $PP && ok "150 registros únicos" || bad "alert scenario"
[ "$(jget $TMP/alert.json '[a["ev"] for a in d["alerts"]]')" = "[1, 2]" ] && ok "2 alertas en 80 s de taquicardia (ev=1 nueva, ev=2 re-aviso), no 80" || bad "alertas: $(jget $TMP/alert.json 'd["alerts"]')"
[ "$(jget $TMP/alert.json 'd["records_flag_artifact_emg"]')" = "5" ] && ok "5 registros con flag de artefacto EMG (bit0)" || bad "flag EMG"

echo "[3/5] Testamento (LWT) y estado retenido"
python3 tools/probe_backend.py $A --seconds 5 --json > $TMP/lwt.json 2>&1 & PP=$!; sleep 1.2
python3 tools/sim_device.py $A --boot 4 lwt > /dev/null; wait $PP
[ "$(jget $TMP/lwt.json 'd["status"]["BIENSA-0001"]["st"]')" = "offline" ] && ok "backend recibe 'offline' al morir el dispositivo sin DISCONNECT" || bad "LWT"
python3 tools/probe_backend.py $A --seconds 2 --json > $TMP/lwt2.json 2>&1
[ "$(jget $TMP/lwt2.json 'd["status"]["BIENSA-0001"]["retain"]')" = "True" ] && ok "backend que llega tarde recibe el estado retenido" || bad "retained"

echo "[4/5] Aislamiento entre dispositivos (ACL por entrega) y client_id forzado"
python3 tools/sim_device.py $A --boot 3 acltest --other BIENSA-0002 > $TMP/acl.out 2>&1 && ok "ACL PASS (sin espionaje, sin suplantación, cmd solo del backend, client_id forzado)" || { bad "ACL"; cat $TMP/acl.out; }

echo "[5/5] Prueba negativa: un payload mal formado debe ser detectado"
python3 tools/probe_backend.py $A --seconds 4 --json > $TMP/neg.json 2>&1 & PP=$!; sleep 1.2
python3 - $A <<'EOF'
import sys, json, ssl, argparse, paho.mqtt.client as mqtt
ap = argparse.ArgumentParser(); ap.add_argument("--port", type=int); ap.add_argument("--tls", action="store_true"); ap.add_argument("--ca"); a = ap.parse_args()
pw = [l.split()[1] for l in open("secrets/credentials.txt") if l.split()[0] == "BIENSA-0001"][0]
c = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2, client_id="BIENSA-0001", protocol=mqtt.MQTTv311)
c.username_pw_set("BIENSA-0001", pw)
if a.tls: c.tls_set(ca_certs=a.ca)
c.connect("127.0.0.1", a.port); c.loop_start()
c.publish("biensa/v1/BIENSA-0001/tele", '{"v":1,"r":[{"b":1,"s":0,"h":9999999}]}', qos=1).wait_for_publish(5)
c.disconnect(); c.loop_stop()
EOF
wait $PP; rc=$?
[ $rc -ne 0 ] && [ "$(jget $TMP/neg.json 'd["schema_error_count"]')" = "1" ] && ok "payload inválido detectado por el esquema (la sonda sale con error)" || bad "validación negativa"

echo; [ $fails -eq 0 ] && echo "TODO OK ($MODE)" || echo "FALLOS: $fails ($MODE) — salidas en $TMP"
exit $fails
