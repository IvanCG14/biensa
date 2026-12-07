#pragma once
// ============================================================================
//  Biensa - Fase 1 - Tipos compartidos entre Core 0 y Core 1 (sin dependencias)
// ============================================================================
#include <stdint.h>

// Banderas de calidad / tamizaje (campo 'flags' del registro)
constexpr uint16_t FLAG_ARTIFACT_EMG    = 1u << 0;   // movimiento somático detectado (EMG)
constexpr uint16_t FLAG_LEAD_OFF        = 1u << 1;   // electrodos desconectados / ADC saturado
constexpr uint16_t FLAG_WARMUP          = 1u << 2;   // filtros aún estabilizándose
constexpr uint16_t FLAG_ADC_GAP         = 1u << 3;   // se perdieron ticks de muestreo en la ventana
constexpr uint16_t FLAG_HR_HIGH         = 1u << 4;   // FC alta sostenida (tamizaje)
constexpr uint16_t FLAG_HR_LOW          = 1u << 5;   // FC baja sostenida (tamizaje)
constexpr uint16_t FLAG_IRREGULAR       = 1u << 6;   // ritmo irregular sostenido (tamizaje)
constexpr uint16_t FLAG_PPG_MISMATCH    = 1u << 7;   // FC por ECG y PPG discrepan > 15 %
constexpr uint16_t FLAG_STORED_OFFLINE  = 1u << 9;   // pasó por Store & Forward
constexpr uint16_t FLAG_TIME_VALID      = 1u << 10;  // epoch_s es confiable (SNTP/RTC)

constexpr uint16_t FLAGS_ALERT_MASK = FLAG_HR_HIGH | FLAG_HR_LOW | FLAG_IRREGULAR;

// Registro de resumen de 1 ventana (32 bytes). Se cifra tal cual en flash.
struct __attribute__((packed)) Measurement {
  uint32_t seq;          // contador dentro del arranque
  uint32_t boot_id;      // contador de arranques (NVS). (boot_id, seq) es único -> deduplicación en backend
  uint32_t uptime_s;     // segundos desde el arranque (siempre disponible)
  uint32_t epoch_s;      // UNIX epoch, 0 si no hay hora válida
  uint16_t hr_ecg_x10;   // FC por ECG, bpm x 10 (0 = sin dato)
  uint16_t hr_ppg_x10;   // FC por PPG, bpm x 10
  uint16_t rr_last_ms;   // último intervalo RR
  uint16_t rr_cv_x1000;  // coef. de variación de RR x 1000
  uint16_t emg_rms;      // pico de RMS EMG en la ventana (cuentas ADC)
  uint16_t flags;
  uint8_t  quality;      // 0..100
  uint8_t  beats;        // latidos detectados en la ventana
  uint8_t  reserved[2];
};
static_assert(sizeof(Measurement) == 32, "Measurement debe medir 32 bytes");
