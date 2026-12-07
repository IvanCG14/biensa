#!/bin/bash
# Roles de mínimo privilegio. Contraseñas desde variables de entorno (docker-compose).
set -euo pipefail
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" \
  -v ing="$DB_INGEST_PASSWORD" -v api="$DB_API_PASSWORD" -v idn="$DB_IDENTITY_PASSWORD" <<'SQL'
CREATE ROLE biensa_ingest   LOGIN PASSWORD :'ing';   -- consumidor MQTT: escribe telemetría; NO ve identity ni auth
CREATE ROLE biensa_api      LOGIN PASSWORD :'api';   -- API clínica: lee clinical/device/auth; NO ve identity
CREATE ROLE biensa_identity LOGIN PASSWORD :'idn';   -- único rol con acceso a PII (solo endpoints de alta/consulta de identidad)

GRANT USAGE ON SCHEMA clinical, device, ops TO biensa_ingest;
GRANT SELECT ON clinical.subject, device.assignment TO biensa_ingest;
GRANT SELECT, INSERT ON device.device TO biensa_ingest;
GRANT SELECT, INSERT, UPDATE ON device.status TO biensa_ingest;
GRANT INSERT ON device.status_event, clinical.measurement, clinical.alert, ops.ingest_reject TO biensa_ingest;
GRANT SELECT ON clinical.measurement, clinical.alert TO biensa_ingest;          -- lectura del registro previo (alertas derivadas)

GRANT USAGE ON SCHEMA clinical, device, auth, audit, ops TO biensa_api;
GRANT SELECT ON ALL TABLES IN SCHEMA clinical, device, auth TO biensa_api;
GRANT INSERT ON device.assignment, device.command_log, auth.refresh_token, audit.access_log TO biensa_api;
GRANT UPDATE (released_at) ON device.assignment TO biensa_api;
GRANT UPDATE (revoked_at) ON auth.refresh_token TO biensa_api;
GRANT UPDATE (failed_attempts, locked_until) ON auth.app_user TO biensa_api;
GRANT INSERT (username, password_hash, role, subject_code, locale, must_change_password, temp_expires_at) ON auth.app_user TO biensa_api;   -- alta de acceso de pacientes
GRANT EXECUTE ON FUNCTION auth.accessible_subjects(uuid) TO biensa_api;
GRANT UPDATE (subject_code) ON clinical.measurement, clinical.alert TO biensa_api;   -- reconciliación al asignar
GRANT UPDATE (ack_by, ack_at) ON clinical.alert TO biensa_api;
GRANT SELECT ON ops.ingest_reject TO biensa_api;

GRANT USAGE ON SCHEMA identity, clinical, auth, audit TO biensa_identity;
GRANT SELECT, INSERT, UPDATE, DELETE ON identity.person, identity.consent TO biensa_identity;
GRANT USAGE ON SEQUENCE clinical.subject_seq TO biensa_identity;
GRANT SELECT, INSERT ON clinical.subject TO biensa_identity;
GRANT SELECT ON auth.app_user TO biensa_identity;
GRANT SELECT ON clinical.community, auth.promotor_community TO biensa_identity;
GRANT INSERT ON auth.promotor_subject, audit.access_log TO biensa_identity;
SQL
