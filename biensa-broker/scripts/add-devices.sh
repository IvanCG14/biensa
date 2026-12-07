#!/usr/bin/env bash
# Agrega dispositivos SIN tocar a los existentes. (gen-users.sh REGENERA todo, incluida la clave de `backend`: no usarlo para añadir.)
#   ./scripts/add-devices.sh BIENSA-9001 BIENSA-9002        o        ./scripts/add-devices.sh --range 9001 9020
# Las claves nuevas se AÑADEN a secrets/credentials.txt. Se hace copia de seguridad del passwd y se recarga el broker (SIGHUP) si está en marcha.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PASSWD="$ROOT/mosquitto/config/passwd"; CRED="$ROOT/secrets/credentials.txt"
BROKER="${BROKER_CONTAINER:-biensa-mosquitto}"
[ -f "$PASSWD" ] && [ -f "$CRED" ] || { echo "faltan $PASSWD o $CRED: crea los usuarios base con gen-users.sh primero"; exit 1; }

ids=()
if [ "${1:-}" = "--range" ]; then
  [[ "${2:-}" =~ ^[0-9]{4}$ && "${3:-}" =~ ^[0-9]{4}$ && "$2" -le "$3" ]] || { echo "uso: --range 9001 9020"; exit 1; }
  for ((n=$2; n<=$3; n++)); do ids+=("$(printf 'BIENSA-%04d' "$n")"); done
else
  [ $# -ge 1 ] || { echo "uso: add-devices.sh BIENSA-NNNN [...]  |  --range DESDE HASTA"; exit 1; }
  ids=("$@")
fi

TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
cp "$PASSWD" "$TMP/passwd"
added=0
for id in "${ids[@]}"; do
  [[ "$id" =~ ^BIENSA-[0-9]{4}$ ]] || { echo "ID inválido: $id (formato BIENSA-0001)"; exit 1; }
  if grep -q "^$id " "$CRED"; then echo "[skip] $id ya existe"; continue; fi
  p="$(openssl rand -hex 16)"
  if command -v mosquitto_passwd >/dev/null; then mosquitto_passwd -b "$TMP/passwd" "$id" "$p"
  else docker run --rm -v "$TMP:/w" eclipse-mosquitto:2 mosquitto_passwd -b /w/passwd "$id" "$p"; fi
  echo "$id $p" >> "$CRED"; added=$((added+1))
done

if [ "$added" -gt 0 ]; then
  cp "$PASSWD" "$PASSWD.bak.$(date +%s)"
  cat "$TMP/passwd" > "$PASSWD"            # escribe EN el mismo archivo: conserva propietario y permisos
  echo "[add-devices] $added dispositivo(s) añadido(s); los existentes (incluido backend) no cambiaron."
  if command -v docker >/dev/null && docker ps --format '{{.Names}}' | grep -qx "$BROKER"; then
    docker kill --signal=HUP "$BROKER" >/dev/null && echo "[add-devices] broker recargado (SIGHUP)."
  else echo "[add-devices] broker no detectado: recárgalo con  docker restart $BROKER"; fi
else echo "[add-devices] nada que añadir."; fi
