"""Matriz de aislamiento por rol contra el API real.
  Requisitos: stack arriba; `cli_seed` ejecutado; variables E2E_PROMOTOR_PASSWORD / E2E_PROMOTOR2_PASSWORD.
  Opcional (activa las pruebas con DATOS reales): E2E_SIM_CMD con {boot}, p. ej.
    python ../biensa-broker/tools/sim_device.py --port 8883 --tls --ca ../biensa-broker/mosquitto/certs/ca.crt --user {device} --cred-file ../biensa-broker/secrets/credentials.txt --boot {boot} --tachy-from 2 --tachy-to 10 live --count 14
  Define también E2E_DEVICE con un equipo DEDICADO a pruebas (p. ej. BIENSA-9020); {device} se sustituye por él.
  Ejecutar:  python -m unittest integration.test_rbac_matrix -v"""
import os, time, unittest
from . import common as c

C1, C2 = "E2E-01", "E2E-02"
P = {}                                   # contexto compartido (se llena en setUpModule)
PATIENT_MEAS_KEYS = {"b", "s", "ts", "hr_ecg_bpm", "quality", "flags"}
PATIENT_FLAGS = {"LEAD_OFF", "WARMUP", "ADC_GAP", "ARTIFACT_EMG"}
CLINICAL = {"HR_HIGH", "HR_LOW", "IRREGULAR", "PPG_MISMATCH", "STORED_OFFLINE", "TIME_VALID"}


def setUpModule():
    pw1, pw2 = os.environ.get("E2E_PROMOTOR_PASSWORD"), os.environ.get("E2E_PROMOTOR2_PASSWORD")
    if not (pw1 and pw2):
        raise unittest.SkipTest("define E2E_PROMOTOR_PASSWORD y E2E_PROMOTOR2_PASSWORD (y ejecuta app.cli_seed)")
    P["p1"], P["p2"] = c.login("e2e.promotor", pw1), c.login("e2e.promotor2", pw2)
    P["A"], P["B"], P["C"] = c.create_subject(P["p1"], C1), c.create_subject(P["p1"], C1), c.create_subject(P["p2"], C2)
    P["a_temp"], P["a"] = c.create_patient(P["p1"], P["A"])
    _, P["b"] = c.create_patient(P["p1"], P["B"])
    P["data"], P["assigned"], P["why"] = False, False, "define E2E_SIM_CMD para probar la redacción con datos reales"
    if os.environ.get("E2E_SIM_CMD"):
        c.run_sim()                                              # 1.ª pasada: registra el equipo en la BD si es nuevo
        st = c.free_device(P["p1"])                              # libera al ocupante (si es visible para e2e.promotor)
        if st == "blocked":
            P["why"] = (f"el equipo {c.DEVICE} está asignado fuera del alcance de e2e.promotor (¿un participante creado a mano?). "
                        "Usa un equipo dedicado: export E2E_DEVICE=BIENSA-9020")
        else:
            s, d = c.call("POST", f"/subjects/{P['A']}/assignment", P["p1"], {"device_id": c.DEVICE})
            if s != 201:
                P["why"] = f"no se pudo asignar {c.DEVICE} a {P['A']}: {s} {d}"
            else:
                P["assigned"] = True
                c.run_sim(); time.sleep(4); P["data"] = True     # 2.ª pasada: ya asignado, deja datos y alerta con dueño


def tearDownModule():
    if P.get("assigned"):                                        # no dejar el equipo ocupado para las pruebas E2E
        c.call("DELETE", f"/subjects/{P['A']}/assignment", P["p1"])


class Unauthenticated(unittest.TestCase):
    def test_every_protected_endpoint_requires_token(self):
        A = P["A"]
        for m, path, body in [("GET", "/auth/me", None), ("GET", "/subjects", None), ("GET", "/communities", None), ("GET", "/devices", None), ("GET", "/alerts", None),
                              ("GET", "/alerts/count", None), ("GET", f"/subjects/{A}", None), ("GET", f"/subjects/{A}/measurements", None), ("GET", f"/subjects/{A}/history", None),
                              ("POST", "/alerts/ack", {"ids": [1]}), ("POST", f"/subjects/{A}/user", {}), ("DELETE", f"/subjects/{A}/identity", {"reason": "x" * 12, "confirm_code": A, "password": "x"})]:
            with self.subTest(m=m, path=path):
                self.assertEqual(c.call(m, path, None, body)[0], 401)


class PatientIsolation(unittest.TestCase):
    def test_patient_cannot_use_promotor_endpoints(self):
        A, t = P["A"], P["a"]
        for m, path, body in [("GET", "/subjects", None), ("GET", "/communities", None), ("GET", "/devices", None), ("GET", "/alerts", None), ("GET", "/alerts/count", None),
                              ("GET", f"/subjects/{A}", None), ("POST", "/alerts/ack", {"ids": [1]}), ("POST", "/alerts/1/ack", None),
                              ("POST", f"/subjects/{A}/assignment", {"device_id": c.DEVICE}), ("POST", f"/subjects/{A}/user", {}),
                              ("POST", f"/subjects/{A}/user/reset-password", None), ("GET", f"/subjects/{A}/identity", None),
                              ("DELETE", f"/subjects/{A}/identity", {"reason": "x" * 12, "confirm_code": A, "password": "x"})]:
            with self.subTest(m=m, path=path):
                self.assertEqual(c.call(m, path, t, body)[0], 403)

    def test_patient_cannot_read_another_subject(self):
        B = P["B"]
        for sub in ("measurements", "latest", "alerts", "history", "device"):
            with self.subTest(sub=sub):
                self.assertEqual(c.call("GET", f"/subjects/{B}/{sub}", P["a"])[0], 404)         # 404: no revela que existe

    def test_patient_can_read_own(self):
        for sub in ("measurements", "latest", "alerts", "history", "device"):
            with self.subTest(sub=sub):
                self.assertEqual(c.call("GET", f"/subjects/{P['A']}/{sub}", P["a"])[0], 200)

    def test_temp_password_token_is_blocked_until_changed(self):
        self.assertEqual(c.call("GET", f"/subjects/{P['A']}/measurements", P["a_temp"])[0], 403)
        s, d = c.call("GET", "/auth/me", P["a_temp"])
        self.assertEqual(s, 200); self.assertTrue(d["must_change_password"])


class PromotorScope(unittest.TestCase):
    def test_promotor_cannot_touch_other_community(self):
        Cc = P["C"]
        for m, path, body in [("GET", f"/subjects/{Cc}", None), ("GET", f"/subjects/{Cc}/measurements", None), ("GET", f"/subjects/{Cc}/identity", None),
                              ("POST", f"/subjects/{Cc}/assignment", {"device_id": c.DEVICE}), ("POST", f"/subjects/{Cc}/user", {}),
                              ("DELETE", f"/subjects/{Cc}/identity", {"reason": "x" * 12, "confirm_code": Cc, "password": "x"})]:
            with self.subTest(m=m, path=path):
                self.assertEqual(c.call(m, path, P["p1"], body)[0], 404)
        self.assertEqual(c.call("GET", f"/subjects/{P['A']}", P["p2"])[0], 404)

    def test_cannot_create_subject_in_foreign_community(self):
        s, _ = c.call("POST", "/subjects", P["p1"], {"full_name": "Fuera Alcance", "id_type": "cedula", "national_id": c.cedula(), "community_code": C2,
                                                     "consent_version": "t", "consent_data_processing": True})
        self.assertEqual(s, 403)

    def test_lists_only_scope(self):
        codes = {r["code"] for r in c.call("GET", "/subjects", P["p1"])[1]}
        self.assertTrue({P["A"], P["B"]} <= codes); self.assertNotIn(P["C"], codes)

    def test_erase_requires_permission_code_and_password(self):
        Cc = P["C"]
        s, d = c.call("DELETE", f"/subjects/{Cc}/identity", P["p2"], {"reason": "prueba de permiso", "confirm_code": Cc, "password": "x"})
        self.assertEqual((s, d["detail"]["code"]), (403, "erase_not_allowed"))                 # promotor2 no es coordinador
        s, d = c.call("DELETE", f"/subjects/{P['B']}/identity", P["p1"], {"reason": "prueba de código", "confirm_code": "V99999", "password": "x"})
        self.assertEqual((s, d["detail"]["code"]), (422, "confirm_mismatch"))
        s, d = c.call("DELETE", f"/subjects/{P['B']}/identity", P["p1"], {"reason": "prueba de clave", "confirm_code": P["B"], "password": "incorrecta"})
        self.assertEqual((s, d["detail"]["code"]), (422, "wrong_password"))
        self.assertEqual(c.call("GET", f"/subjects/{P['B']}/identity", P["p1"])[0], 200)       # nada se borró


class PatientRedactionWithRealData(unittest.TestCase):
    def setUp(self):
        if not P.get("data"):
            if os.environ.get("E2E_SIM_CMD"): self.fail(P["why"])          # configurado pero no pudo preparar datos: FALLA (no se omite en silencio)
            self.skipTest(P["why"])

    def test_measurements_only_safe_fields(self):
        s, d = c.call("GET", f"/subjects/{P['A']}/measurements?limit=500", P["a"])
        self.assertEqual(s, 200); self.assertGreater(d["count"], 0, "el simulador no dejó datos")
        for it in d["items"]:
            self.assertLessEqual(set(it), PATIENT_MEAS_KEYS); self.assertFalse(set(it["flags"]) & CLINICAL)

    def test_alerts_are_neutral(self):
        s, rows = c.call("GET", f"/subjects/{P['A']}/alerts", P["a"])
        self.assertEqual(s, 200); self.assertGreater(len(rows), 0, "el simulador debía provocar una alerta")
        for r in rows: self.assertEqual(set(r), {"id", "ts"})

    def test_device_and_history_redacted(self):
        _, dv = c.call("GET", f"/subjects/{P['A']}/device", P["a"]); self.assertNotIn("device_id", dv)
        _, h = c.call("GET", f"/subjects/{P['A']}/history", P["a"])
        for day in h["days"]: self.assertLessEqual(set(day), {"day", "minutes", "hr_avg", "notice"})
        _, hp = c.call("GET", f"/subjects/{P['A']}/history", P["p1"])
        self.assertTrue(any("hr_min" in day for day in hp["days"]))                           # el promotor sí ve el detalle

    def test_promotor_sees_full_detail(self):
        _, d = c.call("GET", f"/subjects/{P['A']}/measurements?limit=5", P["p1"])
        self.assertIn("rr_ms", d["items"][0]); self.assertIn("flags", d["items"][0])


if __name__ == "__main__":
    unittest.main()
