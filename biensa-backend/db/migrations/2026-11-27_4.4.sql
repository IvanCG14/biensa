-- Entrega 4.4 (delta 3.1b): permiso de supresión + función atómica de supresión LOPDP + índice de alertas pendientes. Idempotente.
BEGIN;
ALTER TABLE auth.app_user ADD COLUMN IF NOT EXISTS can_erase boolean NOT NULL DEFAULT false;   -- "promotor coordinador" designado
CREATE INDEX IF NOT EXISTS alert_pending ON clinical.alert (id DESC) WHERE ack_at IS NULL;

-- Todo o nada en UNA transacción, con los privilegios del propietario (SECURITY DEFINER) para que el rol `biensa_identity`
-- no necesite permisos amplios sobre clinical/device/auth. search_path fijo: sin secuestro de nombres.
CREATE OR REPLACE FUNCTION identity.erase_subject(p_code text, p_actor uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE v_pid uuid; v_rel int; v_users int;
BEGIN
  PERFORM 1 FROM clinical.subject WHERE code = p_code FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'subject_not_found'; END IF;
  SELECT person_id INTO v_pid FROM identity.person WHERE subject_code = p_code;
  IF v_pid IS NULL THEN RAISE EXCEPTION 'already_erased'; END IF;
  DELETE FROM identity.person WHERE person_id = v_pid;                       -- identity.consent cae en cascada: se destruye el vínculo
  UPDATE clinical.subject SET status = 'withdrawn', sex = NULL, age_band = NULL WHERE code = p_code;   -- se quitan cuasi-identificadores
  UPDATE device.assignment SET released_at = now() WHERE subject_code = p_code AND released_at IS NULL;
  GET DIAGNOSTICS v_rel = ROW_COUNT;
  UPDATE auth.refresh_token SET revoked_at = now()
   WHERE revoked_at IS NULL AND user_id IN (SELECT id FROM auth.app_user WHERE subject_code = p_code);
  UPDATE auth.app_user SET is_active = false, password_hash = '!erased', must_change_password = false WHERE subject_code = p_code;
  GET DIAGNOSTICS v_users = ROW_COUNT;
  DELETE FROM auth.promotor_subject WHERE subject_code = p_code;
  INSERT INTO audit.access_log(user_id, role, action, subject_code, detail)
  VALUES (p_actor, 'promotor', 'subject_erase', p_code,
          jsonb_build_object('reason', left(p_reason, 500), 'released_assignments', v_rel, 'disabled_users', v_users));
  RETURN jsonb_build_object('status', 'withdrawn');
END $$;
REVOKE ALL ON FUNCTION identity.erase_subject(text, uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION identity.erase_subject(text, uuid, text) TO biensa_identity;
COMMIT;
