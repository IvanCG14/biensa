import unittest
from app.redact import patient_measurement, redact_event

M = {"b": 1, "s": 5, "ts": "2026-11-28T12:00:00+00:00", "ts_valid": True, "device": "BIENSA-0001", "via": "tele", "hr_ecg_bpm": 130.0, "hr_ppg_bpm": 129.0,
     "rr_ms": 460, "rr_cv": 0.2, "emg_rms": 9, "quality": 90, "flags": ["HR_HIGH", "IRREGULAR", "LEAD_OFF", "TIME_VALID", "STORED_OFFLINE", "ARTIFACT_EMG"]}


class Redact(unittest.TestCase):
    def test_measurement_only_safe_fields(self):
        r = patient_measurement(M)
        self.assertEqual(set(r), {"b", "s", "ts", "hr_ecg_bpm", "quality", "flags"})
        self.assertEqual(sorted(r["flags"]), ["ARTIFACT_EMG", "LEAD_OFF"])        # HR_HIGH / IRREGULAR nunca llegan al paciente
        for k in ("hr_ppg_bpm", "rr_ms", "rr_cv", "emg_rms", "device", "via"): self.assertNotIn(k, r)
    def test_alert_event_is_neutral(self):
        r = redact_event({"type": "alert", "id": 7, "subject": "V01", "device": "BIENSA-0001", "ev": 1, "mask": 16, "flags": ["HR_HIGH"], "hr_bpm": 130.0, "ts": "t"})
        self.assertEqual(r, {"type": "alert", "subject": "V01", "ts": "t"})        # sin id, tipo, cifras ni equipo
    def test_device_status_drops_rssi_and_backlog(self):
        self.assertEqual(redact_event({"type": "device_status", "subject": "V01", "device": "B", "st": "online", "rssi": -60, "backlog": 3}),
                         {"type": "device_status", "subject": "V01", "st": "online"})
    def test_measurement_event(self):
        r = redact_event({"type": "measurement", "subject": "V01", **M}); self.assertNotIn("rr_ms", r); self.assertEqual(r["subject"], "V01")
    def test_unknown_event_dropped(self): self.assertIsNone(redact_event({"type": "x"}))
    def test_alert_blob_has_no_figures_or_labels(self):
        blob = str(redact_event({"type": "alert", "id": 9, "subject": "V01", "flags": ["HR_HIGH"], "hr_bpm": 130.0, "mask": 16, "ts": "t"}))
        for bad in ("HR_HIGH", "HR_LOW", "IRREGULAR", "130", "hr_bpm", "mask", "flags"): self.assertNotIn(bad, blob)
    def test_measurement_blob_has_no_clinical_labels(self):
        blob = str(patient_measurement(M))
        for bad in ("HR_HIGH", "HR_LOW", "IRREGULAR", "PPG", "STORED_OFFLINE", "rr_", "emg"): self.assertNotIn(bad, blob)
        self.assertIn("130.0", blob)                       # su propio último valor SÍ es visible (decisión de producto aprobada)

if __name__ == "__main__":
    unittest.main()
