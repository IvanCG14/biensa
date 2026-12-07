#!/usr/bin/env bash
# Crea mosquitto/config/passwd con el usuario 'backend' y los dispositivos indicados, con claves aleatorias.
#   ./scripts/gen-users.sh BIENSA-0001 BIENSA-0002
# Las claves en claro se guardan UNA vez en secrets/credentials.txt (chmod 600, fuera de git). En el broker solo hay hashes.
set -euo pipefail
[ $# -ge 1 ] || { echo "uso: gen-users.sh <DEVICE_ID> [DEVICE_ID...]"; exit 1; }
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PASSWD="$ROOT/mosquitto/config/passwd"
CRED="$ROOT/secrets/credentials.txt"

mkdir -p "$(dirname "$PASSWD")" "$ROOT/secrets"
umask 077
: > "$CRED"
rm -f "$PASSWD"

mkpass() {
  local create_flag="$1"
  local user="$2"
  local pass="$3"
  local target_file="/w/$(basename "$PASSWD")"

  if command -v mosquitto_passwd >/dev/null; then
    if [ "$create_flag" -eq 1 ]; then
      mosquitto_passwd -c -b "$PASSWD" "$user" "$pass"
    else
      mosquitto_passwd -b "$PASSWD" "$user" "$pass"
    fi
  else
    if [ "$create_flag" -eq 1 ]; then
      docker run --rm -v "$(dirname "$PASSWD"):/w" eclipse-mosquitto:2 mosquitto_passwd -c -b "$target_file" "$user" "$pass"
    else
      docker run --rm -v "$(dirname "$PASSWD"):/w" eclipse-mosquitto:2 mosquitto_passwd -b "$target_file" "$user" "$pass"
    fi
  fi
}

first=1
for u in backend "$@"; do
  [[ "$u" == "backend" || "$u" =~ ^BIENSA-[0-9]{4}$ ]] || { echo "ID inválido: $u (formato BIENSA-0001)"; exit 1; }
  p="$(openssl rand -hex 16)"
  mkpass "$first" "$u" "$p"
  first=0
  echo "$u $p" >> "$CRED"
done

chmod 640 "$PASSWD" 2>/dev/null || true
if [ -f "$ROOT/mosquitto/config/acl" ]; then
  chmod 640 "$ROOT/mosquitto/config/acl" 2>/dev/null || true
fi

echo "[users] $(wc -l < "$CRED") usuarios creados. Claves en: $CRED"
echo "[users] El contenedor corre como uid 1883. Si no puede leer:  sudo chown 1883:1883 $PASSWD"