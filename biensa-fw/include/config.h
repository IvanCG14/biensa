#pragma once
// ============================================================================
//  Biensa - Fase 1 - Configuración central (macros puras, sin dependencias)
// ============================================================================

// --- Identidad -------------------------------------------------------------
// El dispositivo NUNCA conoce la identidad de la persona. El vínculo
// dispositivo <-> código pseudonimizado (V01, V02...) vive solo en el backend.
#define DEVICE_ID "BIENSA-0002"

#ifndef BIENSA_SIM_SIGNALS
#define BIENSA_SIM_SIGNALS 0   // 1 = señales sintéticas (banco sin sensores)
#endif
#ifndef BIENSA_DEV_MODE
#define BIENSA_DEV_MODE 0      // 1 = genera clave AES en NVS si no existe (solo desarrollo)
#endif

// --- Pines (SOLO ADC1: ADC2 es incompatible con Wi-Fi) -----------------------
#define PIN_ECG 36   // ADC1_CH0
#define PIN_PPG 34   // ADC1_CH6
#define PIN_EMG 39   // ADC1_CH3

// --- Núcleos / prioridades ----------------------------------------------------
#define CORE_SENSE   0
#define CORE_NET     1
#define ACQ_PRIO     24     // máxima prioridad usable (configMAX_PRIORITIES-1): la tarea es corta y se bloquea
#define ACQ_STACK    6144
#define NET_PRIO     3
#define NET_STACK    10240
#define Q_MEAS_LEN   64     // 64 s de margen a 1 registro/s

// --- Muestreo y ventanas --------------------------------------------------------
#define FS_HZ            500      // 500 Hz: EMG utilizable hasta ~250 Hz (Nyquist)
#define ACQ_WINDOW_S     1        // 1 registro de resumen por segundo
#define WARMUP_S         5
#define ADC_RAIL_LO      40
#define ADC_RAIL_HI      4055

// --- ECG ----------------------------------------------------------------------
#define ECG_HP_HZ        0.5f
#define ECG_LP_HZ        40.0f
#define MAINS_HZ         60.0f    // Ecuador: 60 Hz
#define QRS_MWI_MS       150
#define QRS_REFRACT_MS   200
#define QRS_SETTLE_MS    1500
#define QRS_LEARN_MS     2000
#define RR_MIN_MS        300
#define RR_MAX_MS        2000

// --- EMG (detector de artefacto por movimiento) ------------------------------------
#define EMG_HP_HZ        20.0f
#define EMG_BLOCK_MS     100
#define EMG_ART_THRESH   60.0f    // cuentas ADC RMS tras filtrado. CALIBRAR con el AFE real.
#define EMG_ART_HOLD_WIN 1        // ventanas extra marcadas tras un artefacto

// --- PPG ---------------------------------------------------------------------------
#define PPG_HP_HZ        0.5f
#define PPG_LP_HZ        5.0f
#define PPG_INVERT       0
#define PPG_MIN_AMP      15.0f
#define PPG_REFRACT_MS   300
#define PPG_MISMATCH_FRAC 0.15f

// --- Umbrales de tamizaje (a validar por el equipo médico) ----------------------------
#define HR_HIGH_BPM      120
#define HR_LOW_BPM       50
#define IRR_CV_THR       0.20f
#define ALERT_PERSIST_WIN 10      // ventanas consecutivas válidas antes de levantar la bandera

// --- Store & Forward ---------------------------------------------------------------
#define SF_REC_BYTES     60       // IV(12) + dato(32) + tag GCM(16)
#define SF_FLUSH_N       10       // registros acumulados en RAM antes de escribir a flash
#define SF_SEG_RECORDS   256      // registros por segmento (~15 KB)
#define SF_MIN_FREE_BYTES (64*1024)
#define SYNC_BATCH       8        // registros por ráfaga MQTT
#define SYNC_MIN_GAP_MS  50
#define SYNC_ACK_TIMEOUT_MS 5000
#define INFLIGHT_N       16
#define INFLIGHT_TIMEOUT_MS 5000

// --- Red: protocolo v1 (DEFINITIVO, Fase 2) ---------------------------------------------
// Identidad = segmento del tópico. Usuario MQTT == client_id == DEVICE_ID (lo exige el broker).
#define TOPIC_BASE   "biensa/v1/" DEVICE_ID
#define TOPIC_TELE   TOPIC_BASE "/tele"     // dispositivo -> backend, QoS1, no retenido
#define TOPIC_ALERT  TOPIC_BASE "/alert"    // dispositivo -> backend, QoS1, flanco de subida + re-aviso
#define TOPIC_SYNC   TOPIC_BASE "/sync"     // dispositivo -> backend, QoS1, backlog en ráfagas
#define TOPIC_STATUS TOPIC_BASE "/status"   // dispositivo -> backend, QoS1, RETENIDO (+ LWT)
#define TOPIC_CMD    TOPIC_BASE "/cmd"      // backend -> dispositivo (reservado; sin uso en Fase 2)
#define FW_VERSION       "1.0.0"
#define ALERT_RENOTIFY_MS 60000UL
#define MQTT_KEEPALIVE_S 30
#define NTP_SERVER   "pool.ntp.org"
