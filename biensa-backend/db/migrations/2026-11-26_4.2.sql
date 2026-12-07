-- Fase 3.1(a) + entrega 4.2: comunidades, alcance por comunidad, acceso de pacientes con cambio obligatorio.
-- Ejecutar como biensa_owner sobre una base ya creada. Idempotente.
BEGIN;
CREATE TABLE IF NOT EXISTS clinical.community (
  code        text PRIMARY KEY CHECK (code ~ '^[A-Z0-9-]{2,16}$'),
  name        text NOT NULL, parish text NOT NULL, canton text NOT NULL, province text NOT NULL,
  name_norm   text NOT NULL, parish_norm text NOT NULL,            -- sin tildes/minúsculas: evita "San Juan" vs "Comunidad San Juan"
  active      boolean NOT NULL DEFAULT true,
  UNIQUE (province, canton, parish_norm, name_norm)
);
ALTER TABLE clinical.subject ADD COLUMN IF NOT EXISTS community_code text REFERENCES clinical.community(code);
CREATE INDEX IF NOT EXISTS subject_community ON clinical.subject(community_code);

CREATE TABLE IF NOT EXISTS auth.promotor_community (
  user_id uuid NOT NULL REFERENCES auth.app_user(id) ON DELETE CASCADE,
  community_code text NOT NULL REFERENCES clinical.community(code),
  PRIMARY KEY (user_id, community_code)
);
ALTER TABLE auth.app_user
  ADD COLUMN IF NOT EXISTS must_change_password boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS temp_expires_at timestamptz,
  ADD COLUMN IF NOT EXISTS password_changed_at timestamptz;

-- Sujetos accesibles = asignación explícita (relevos/excepciones) UNION comunidades del promotor
CREATE OR REPLACE FUNCTION auth.accessible_subjects(uid uuid) RETURNS SETOF text LANGUAGE sql STABLE AS $$
  SELECT subject_code FROM auth.promotor_subject WHERE user_id = uid
  UNION
  SELECT s.code FROM clinical.subject s JOIN auth.promotor_community pc ON pc.community_code = s.community_code WHERE pc.user_id = uid
$$;

GRANT USAGE ON SCHEMA auth TO biensa_api, biensa_identity;
GRANT SELECT ON clinical.community, auth.promotor_community TO biensa_api, biensa_identity;
GRANT EXECUTE ON FUNCTION auth.accessible_subjects(uuid) TO biensa_api;
GRANT INSERT (username, password_hash, role, subject_code, locale, must_change_password, temp_expires_at) ON auth.app_user TO biensa_api;
GRANT UPDATE (password_hash, must_change_password, temp_expires_at, password_changed_at) ON auth.app_user TO biensa_api;
REVOKE INSERT ON auth.promotor_subject FROM biensa_identity;   -- el alcance ya no se concede al crear
COMMIT;
