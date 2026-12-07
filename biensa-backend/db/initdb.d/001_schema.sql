-- ============================================================================
--  Biensa - Fase 3 - Esquema PostgreSQL 16
--  Separación estricta:  identity (PII, cifrada)  |  clinical (solo seudónimos V01..)  |  device  |  auth  |  audit  |  ops
--  Sentido de la referencia: identity -> clinical (nunca al revés). clinical no contiene ninguna columna que apunte a una persona.
-- ============================================================================
CREATE EXTENSION IF NOT EXISTS btree_gist;     -- exclusión de solapamiento en asignaciones
CREATE EXTENSION IF NOT EXISTS pgcrypto;       -- solo gen_random_uuid(); el cifrado de PII se hace en la aplicación

CREATE SCHEMA identity;  CREATE SCHEMA clinical;  CREATE SCHEMA device;
CREATE SCHEMA auth;      CREATE SCHEMA audit;     CREATE SCHEMA ops;

-- ───────────────────────────── clinical (seudonimizado) ─────────────────────────────
CREATE TABLE clinical.community (
  code        text PRIMARY KEY CHECK (code ~ '^[A-Z0-9-]{2,16}$'),
  name        text NOT NULL, parish text NOT NULL, canton text NOT NULL, province text NOT NULL,
  name_norm   text NOT NULL, parish_norm text NOT NULL,
  active      boolean NOT NULL DEFAULT true,
  UNIQUE (province, canton, parish_norm, name_norm)
);
CREATE SEQUENCE clinical.subject_seq;
CREATE TABLE clinical.subject (
  code        text PRIMARY KEY DEFAULT ('V' || lpad(nextval('clinical.subject_seq')::text, 2, '0')),
  status      text NOT NULL DEFAULT 'active' CHECK (status IN ('active','withdrawn')),
  sex         text CHECK (sex IN ('F','M','X')),          -- cuasi-identificador: opcional
  age_band    text CHECK (age_band ~ '^[0-9]{1,2}-[0-9]{1,2}$|^[0-9]{2}\+$'),  -- '40-49'; nunca fecha de nacimiento
  community_code text REFERENCES clinical.community(code),
  enrolled_at timestamptz NOT NULL DEFAULT now(),
  CHECK (code ~ '^V[0-9]{2,}$')
);
CREATE INDEX subject_community ON clinical.subject(community_code);

-- ───────────────────────────── identity (PII cifrada en columna) ─────────────────────
-- *_enc = 0x01 || nonce(12) || AES-256-GCM(ct||tag); AAD = person_id:campo  (ver app/crypto.py)
CREATE TABLE identity.person (
  person_id        uuid PRIMARY KEY,
  subject_code     text NOT NULL UNIQUE REFERENCES clinical.subject(code),
  id_type          text NOT NULL CHECK (id_type IN ('cedula','passport')),
  national_id_hash bytea NOT NULL UNIQUE,      -- HMAC-SHA256 (índice ciego): unicidad/búsqueda sin descifrar
  national_id_enc  bytea NOT NULL,
  full_name_enc    bytea NOT NULL,
  birth_date_enc   bytea,
  phone_enc        bytea,
  key_version      smallint NOT NULL DEFAULT 1,
  created_by       uuid NOT NULL,
  created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE identity.consent (                -- LOPDP: consentimiento libre, específico, informado e inequívoco
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  person_id   uuid NOT NULL REFERENCES identity.person(person_id) ON DELETE CASCADE,
  purpose     text NOT NULL CHECK (purpose IN ('screening','data_processing','research')),
  version     text NOT NULL,                   -- versión del texto aceptado
  granted_at  timestamptz NOT NULL DEFAULT now(),
  revoked_at  timestamptz
);

-- ───────────────────────────── device ─────────────────────────────
CREATE TABLE device.device (
  device_id     text PRIMARY KEY CHECK (device_id ~ '^BIENSA-[0-9]{4}$'),
  registered_at timestamptz NOT NULL DEFAULT now(),
  notes         text
);
CREATE TABLE device.assignment (               -- wearable <-> seudónimo, con vigencia
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  device_id    text NOT NULL REFERENCES device.device,
  subject_code text NOT NULL REFERENCES clinical.subject(code),
  assigned_at  timestamptz NOT NULL DEFAULT now(),
  released_at  timestamptz,
  assigned_by  uuid NOT NULL,
  CHECK (released_at IS NULL OR released_at > assigned_at),
  EXCLUDE USING gist (device_id    WITH =, tstzrange(assigned_at, released_at, '[)') WITH &&),
  EXCLUDE USING gist (subject_code WITH =, tstzrange(assigned_at, released_at, '[)') WITH &&)
);
CREATE TABLE device.status (                   -- estado actual (1 fila por dispositivo)
  device_id    text PRIMARY KEY REFERENCES device.device,
  st           text CHECK (st IN ('online','offline')),
  fw           text, boot_id bigint, backlog int, rssi int, battery_mv int,
  status_at    timestamptz,                    -- cuándo el backend registró el último status
  last_seen_at timestamptz                     -- último mensaje de datos/alerta/status en vivo
);
CREATE TABLE device.status_event (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  device_id text NOT NULL REFERENCES device.device,
  st text NOT NULL, fw text, boot_id bigint, backlog int, rssi int, battery_mv int,
  received_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE device.command_log (              -- auditoría de /cmd (el firmware v1 aún no define comandos)
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  device_id text NOT NULL REFERENCES device.device,
  issued_by uuid NOT NULL, cmd jsonb NOT NULL, issued_at timestamptz NOT NULL DEFAULT now()
);

-- ───────────────────────────── clinical.measurement / alert ─────────────────────────
CREATE TABLE clinical.measurement (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  device_id    text   NOT NULL REFERENCES device.device,
  boot_id      bigint NOT NULL,
  seq          bigint NOT NULL,
  uptime_s     bigint NOT NULL,
  ts           timestamptz NOT NULL,           -- hora efectiva del registro
  ts_valid     boolean NOT NULL,               -- true = viene del RTC/SNTP; false = se usó received_at
  received_at  timestamptz NOT NULL,
  via          text NOT NULL CHECK (via IN ('tele','sync')),
  hr_ecg_x10   int NOT NULL, hr_ppg_x10 int NOT NULL,   -- bpm x10, 0 = sin dato (se conserva el valor crudo del contrato)
  rr_ms        int NOT NULL, rr_cv_x1000 int NOT NULL,  -- cv = coef. de variación de RR x1000 (NO es SDNN en ms)
  emg_rms      int NOT NULL, quality smallint NOT NULL, flags int NOT NULL,
  subject_code text REFERENCES clinical.subject(code),  -- NULL = dispositivo sin asignar en ese instante
  CONSTRAINT measurement_dedup UNIQUE (device_id, boot_id, seq)
);
CREATE INDEX measurement_subject_ts ON clinical.measurement (subject_code, ts) WHERE subject_code IS NOT NULL;
CREATE INDEX measurement_unassigned ON clinical.measurement (device_id, ts)   WHERE subject_code IS NULL;

CREATE TABLE clinical.alert (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  device_id    text   NOT NULL REFERENCES device.device,
  boot_id      bigint NOT NULL, seq bigint NOT NULL,
  ev           smallint NOT NULL CHECK (ev IN (1,2)),
  alert_mask   smallint NOT NULL CHECK (alert_mask BETWEEN 1 AND 112),
  ts timestamptz NOT NULL, ts_valid boolean NOT NULL, received_at timestamptz NOT NULL,
  hr_x10 int NOT NULL, quality smallint NOT NULL, flags int NOT NULL,
  source       text NOT NULL CHECK (source IN ('alert_topic','sync_derived')),
  is_historical boolean NOT NULL,              -- true = no genera notificación push
  subject_code text REFERENCES clinical.subject(code),
  ack_by uuid, ack_at timestamptz,
  CONSTRAINT alert_dedup UNIQUE (device_id, boot_id, seq, ev, source)
);
CREATE INDEX alert_subject_ts ON clinical.alert (subject_code, ts DESC) WHERE subject_code IS NOT NULL;

-- ───────────────────────────── auth ─────────────────────────────
CREATE TABLE auth.app_user (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  username text NOT NULL UNIQUE CHECK (username = lower(username)),   -- sin PII (p. ej. 'promotor.nn' / 'v01')
  password_hash text NOT NULL,                                        -- argon2id
  role text NOT NULL CHECK (role IN ('promotor','paciente')),
  subject_code text REFERENCES clinical.subject(code),
  locale text NOT NULL DEFAULT 'es' CHECK (locale IN ('es','qu')),    -- 'qu' = kichwa
  is_active boolean NOT NULL DEFAULT true,
  failed_attempts int NOT NULL DEFAULT 0, locked_until timestamptz,
  must_change_password boolean NOT NULL DEFAULT false, temp_expires_at timestamptz, password_changed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((role = 'paciente' AND subject_code IS NOT NULL) OR (role = 'promotor' AND subject_code IS NULL))
);
CREATE UNIQUE INDEX one_user_per_subject ON auth.app_user(subject_code) WHERE subject_code IS NOT NULL;
CREATE TABLE auth.promotor_subject (            -- alcance del promotor (mínimo privilegio)
  user_id uuid NOT NULL REFERENCES auth.app_user(id) ON DELETE CASCADE,
  subject_code text NOT NULL REFERENCES clinical.subject(code),
  PRIMARY KEY (user_id, subject_code)
);
CREATE TABLE auth.promotor_community (
  user_id uuid NOT NULL REFERENCES auth.app_user(id) ON DELETE CASCADE,
  community_code text NOT NULL REFERENCES clinical.community(code),
  PRIMARY KEY (user_id, community_code)
);
CREATE FUNCTION auth.accessible_subjects(uid uuid) RETURNS SETOF text LANGUAGE sql STABLE AS $$
  SELECT subject_code FROM auth.promotor_subject WHERE user_id = uid
  UNION
  SELECT s.code FROM clinical.subject s JOIN auth.promotor_community pc ON pc.community_code = s.community_code WHERE pc.user_id = uid
$$;
CREATE TABLE auth.refresh_token (
  jti uuid PRIMARY KEY, user_id uuid NOT NULL REFERENCES auth.app_user(id) ON DELETE CASCADE,
  issued_at timestamptz NOT NULL DEFAULT now(), expires_at timestamptz NOT NULL, revoked_at timestamptz,
  rotated_at timestamptz 
);

-- ───────────────────────────── audit / ops ─────────────────────────────
CREATE TABLE audit.access_log (                 -- trazabilidad de accesos (LOPDP): solo INSERT
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  at timestamptz NOT NULL DEFAULT now(), user_id uuid, role text, action text NOT NULL,
  subject_code text, ip inet, detail jsonb
);
CREATE FUNCTION audit.deny_mutation() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'audit.access_log es append-only'; END $$;
CREATE TRIGGER access_log_immutable BEFORE UPDATE OR DELETE ON audit.access_log FOR EACH ROW EXECUTE FUNCTION audit.deny_mutation();

CREATE TABLE ops.ingest_reject (                -- mensajes MQTT inválidos (cuarentena; no se reintentan)
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  received_at timestamptz NOT NULL DEFAULT now(), topic text NOT NULL, payload bytea NOT NULL, reason text NOT NULL
);
