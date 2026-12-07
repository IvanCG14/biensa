#!/usr/bin/env bash
# Genera la CA de Biensa (una sola vez) y un certificado de servidor para el broker.
#   ./scripts/gen-certs.sh <hostname> [ip1,ip2,...]
#   ./scripts/gen-certs.sh broker.biensa.local 192.168.1.50
# - La CA (10 años) es lo que se PEGA en el firmware (MQTT_CA_PEM). El certificado del servidor (397 días) se puede
#   renovar sin tocar los dispositivos, mientras la CA no cambie.
# - El host/IP que use el ESP32 en MQTT_URI DEBE estar en el SAN (esp-mqtt valida el nombre).
# - Curva P-256: handshake rápido y certificados pequeños (importante para batería). Si algún cliente no la
#   soportara, cambiar a RSA-2048 (ver README).
set -euo pipefail
export MSYS_NO_PATHCONV=1
HOST="${1:?uso: gen-certs.sh <hostname> [ip1,ip2,...]}"
IPS="${2:-}"
OUT="${OUT:-$(cd "$(dirname "$0")/.." && pwd)/mosquitto/certs}"
mkdir -p "$OUT"; cd "$OUT"

if [ ! -f ca.key ] || [ ! -f ca.crt ]; then
  openssl ecparam -name prime256v1 -genkey -noout -out ca.key
  openssl req -x509 -new -key ca.key -sha256 -days 3650 -subj "/O=Biensa/CN=Biensa Root CA" -out ca.crt \
    -addext "basicConstraints=critical,CA:TRUE,pathlen:0" -addext "keyUsage=critical,keyCertSign,cRLSign"
  echo "[certs] CA nueva creada (ca.key: GUARDAR OFFLINE, no va al servidor)"
fi

SAN="DNS:${HOST}"
for ip in ${IPS//,/ }; do SAN="${SAN},IP:${ip},DNS:${ip}"; done

openssl ecparam -name prime256v1 -genkey -noout -out server.key
openssl req -new -key server.key -subj "/O=Biensa/CN=${HOST}" -out server.csr
printf "subjectAltName=%s\nbasicConstraints=CA:FALSE\nkeyUsage=digitalSignature\nextendedKeyUsage=serverAuth\n" "$SAN" > extfile.cnf
openssl x509 -req -in server.csr -CA ca.crt -CAkey ca.key -CAcreateserial -days 397 -sha256 -out server.crt -extfile extfile.cnf
rm -f extfile.cnf server.csr

chmod 644 ca.crt server.crt; chmod 640 server.key; chmod 600 ca.key
echo "[certs] servidor: SAN=${SAN}"
echo "[certs] Si el contenedor no puede leer la clave:  sudo chown 1883:1883 $OUT/server.key"
echo "[certs] Para el firmware, pegar en secrets.h (MQTT_CA_PEM) el contenido de $OUT/ca.crt"
