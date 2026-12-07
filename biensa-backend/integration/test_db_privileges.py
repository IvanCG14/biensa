"""Privilegios de PostgreSQL por rol (mínimo privilegio / separación LOPDP). Requiere el stack arriba y `docker` en el PATH.
  Ejecutar:  python -m unittest integration.test_db_privileges -v"""
import shutil, unittest
from . import common as c

DENIED = "permission denied"


def setUpModule():
    if not shutil.which("docker"):
        raise unittest.SkipTest("docker no disponible")
    rc, out = c.psql("biensa_owner", "SELECT 1")
    if rc != 0:
        raise unittest.SkipTest(f"no se pudo ejecutar psql en el contenedor db: {out[:200]}")


class NoAccessToIdentity(unittest.TestCase):
    def test_roles_cannot_read_identity(self):
        for role in ("biensa_ingest", "biensa_api"):
            for sql in ("SELECT count(*) FROM identity.person", "SELECT count(*) FROM identity.consent", "SELECT national_id_hash FROM identity.person"):
                with self.subTest(role=role, sql=sql):
                    rc, out = c.psql(role, sql)
                    self.assertNotEqual(rc, 0); self.assertIn(DENIED, out)

    def test_roles_cannot_write_identity(self):
        for role in ("biensa_ingest", "biensa_api"):
            rc, out = c.psql(role, "DELETE FROM identity.person"); self.assertNotEqual(rc, 0); self.assertIn(DENIED, out)

    def test_cannot_call_erase_function(self):
        for role in ("biensa_ingest", "biensa_api"):
            rc, out = c.psql(role, "SELECT identity.erase_subject('V00', gen_random_uuid(), 'x')"); self.assertNotEqual(rc, 0); self.assertIn(DENIED, out)


class IngestRoleIsMinimal(unittest.TestCase):
    def test_ingest_cannot_read_users_or_tokens(self):
        for sql in ("SELECT password_hash FROM auth.app_user", "SELECT * FROM auth.refresh_token", "SELECT * FROM audit.access_log"):
            with self.subTest(sql=sql):
                rc, out = c.psql("biensa_ingest", sql); self.assertNotEqual(rc, 0); self.assertIn(DENIED, out)

    def test_ingest_cannot_modify_clinical_subjects_or_measurements(self):
        for sql in ("UPDATE clinical.subject SET status='active'", "DELETE FROM clinical.measurement", "UPDATE clinical.measurement SET quality=0"):
            with self.subTest(sql=sql):
                rc, out = c.psql("biensa_ingest", sql); self.assertNotEqual(rc, 0); self.assertIn(DENIED, out)

    def test_ingest_can_do_its_job(self):
        self.assertEqual(c.psql("biensa_ingest", "SELECT count(*) FROM clinical.measurement")[0], 0)
        self.assertEqual(c.psql("biensa_ingest", "SELECT count(*) FROM device.assignment")[0], 0)


class ApiRoleLimits(unittest.TestCase):
    def test_api_cannot_alter_audit_or_clinical_data(self):
        for sql in ("DELETE FROM audit.access_log", "UPDATE audit.access_log SET action='x'", "DELETE FROM clinical.measurement", "INSERT INTO clinical.subject DEFAULT VALUES"):
            with self.subTest(sql=sql):
                rc, out = c.psql("biensa_api", sql); self.assertNotEqual(rc, 0)

    def test_api_cannot_grant_erase_to_itself(self):
        rc, out = c.psql("biensa_api", "UPDATE auth.app_user SET can_erase = true"); self.assertNotEqual(rc, 0); self.assertIn(DENIED, out)


class IdentityRoleLimits(unittest.TestCase):
    def test_identity_role_cannot_read_measurements(self):
        rc, out = c.psql("biensa_identity", "SELECT count(*) FROM clinical.measurement"); self.assertNotEqual(rc, 0); self.assertIn(DENIED, out)

    def test_audit_is_append_only_even_for_owner(self):
        rc, out = c.psql("biensa_owner", "UPDATE audit.access_log SET action='x' WHERE false OR id = (SELECT min(id) FROM audit.access_log)")
        if rc == 0 and out.endswith("UPDATE 0"): self.skipTest("audit.access_log vacío")
        self.assertNotEqual(rc, 0); self.assertIn("append-only", out)


if __name__ == "__main__":
    unittest.main()
