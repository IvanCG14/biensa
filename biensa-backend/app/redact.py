"""Redacción para el rol PACIENTE (pura, testeable). Se aplica en el SERVIDOR (REST y WebSocket): ocultar en pantalla no basta.
El paciente recibe: frecuencia cardiaca ECG, calidad y avisos de COLOCACIÓN del sensor. Nunca: etiquetas clínicas
(HR_HIGH/HR_LOW/IRREGULAR/PPG_MISMATCH), cifras de alerta, RR, HRV, EMG, PPG, identificadores técnicos del equipo ni RSSI."""
PATIENT_FLAGS = {"LEAD_OFF", "WARMUP", "ADC_GAP", "ARTIFACT_EMG"}        # solo estados de colocación/medición


def patient_measurement(m: dict) -> dict:
    return {"b": m.get("b"), "s": m.get("s"), "ts": m["ts"], "hr_ecg_bpm": m.get("hr_ecg_bpm"), "quality": m.get("quality"),
            "flags": [f for f in m.get("flags", []) if f in PATIENT_FLAGS]}


def redact_event(ev: dict) -> dict | None:
    """Evento WebSocket -> versión para paciente (None = no se envía)."""
    t = ev.get("type")
    if t == "measurement":
        return {"type": "measurement", "subject": ev.get("subject"), **patient_measurement(ev)}
    if t == "alert":
        return {"type": "alert", "subject": ev.get("subject"), "ts": ev.get("ts")}          # aviso neutro: sin tipo ni cifras
    if t == "device_status":
        return {"type": "device_status", "subject": ev.get("subject"), "st": ev.get("st")}
    return None
