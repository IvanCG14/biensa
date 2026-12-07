#!/bin/bash
# Instalaciones NUEVAS: aplica db/migrations/*.sql (idempotentes) en orden, después de 001_schema y 002_roles.
# Así 001/002 no tienen que duplicar cada cambio y las bases nuevas quedan idénticas a las migradas.
set -euo pipefail
for f in /migrations/*.sql; do
  echo "aplicando $f"
  psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" -f "$f"
done
