-- Fase 3.1 (d)+(e): para bases ya creadas. Ejecutar como biensa_owner. Idempotente.
BEGIN;
ALTER TABLE auth.refresh_token ADD COLUMN IF NOT EXISTS rotated_at timestamptz;   -- distingue rotación (gracia) de logout/robo
GRANT UPDATE (rotated_at) ON auth.refresh_token TO biensa_api;
GRANT UPDATE (locale)     ON auth.app_user      TO biensa_api;                    -- PATCH /auth/me
COMMIT;
