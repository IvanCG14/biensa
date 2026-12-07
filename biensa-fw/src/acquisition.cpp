// ============================================================================
//  Biensa - Fase 1 - CORE 0: muestreo por timer de hardware + bioseñales
//
//  Timer de hardware (ISR en IRAM) --notificación--> tarea 'acq' (Core 0) --xQueue--> Core 1
//  La ISR no toca el ADC: solo notifica. La tarea lee el ADC1 y alimenta el DSP.
// ============================================================================
#include "app.h"
#include "dsp.h"
#include "sim.h"
#include <driver/timer.h>
#include <esp_timer.h>
#include <time.h>

volatile bool  g_sim_emg_burst = false;
volatile bool  g_sim_leadoff = false;
volatile float g_sim_hr = 72.0f;

static TaskHandle_t s_acq = nullptr;
static volatile int64_t s_tick_us = 0;

// ISR del timer: se registra DESDE la tarea de Core 0, así la interrupción vive en Core 0.
static bool IRAM_ATTR onSampleTick(void*) {
  BaseType_t woken = pdFALSE;
  s_tick_us = esp_timer_get_time();
  vTaskNotifyGiveFromISR(s_acq, &woken);
  return woken == pdTRUE;
}

static void sampling_timer_start() {
  timer_config_t c;
  memset(&c, 0, sizeof(c));
  c.divider = 80;                       // 80 MHz / 80 = 1 MHz
  c.counter_dir = TIMER_COUNT_UP;
  c.counter_en = TIMER_PAUSE;
  c.alarm_en = TIMER_ALARM_EN;
  c.auto_reload = TIMER_AUTORELOAD_EN;
  c.intr_type = TIMER_INTR_LEVEL;
  timer_init(TIMER_GROUP_0, TIMER_0, &c);
  timer_set_counter_value(TIMER_GROUP_0, TIMER_0, 0);
  timer_set_alarm_value(TIMER_GROUP_0, TIMER_0, 1000000ULL / FS_HZ);
  timer_enable_intr(TIMER_GROUP_0, TIMER_0);
  timer_isr_callback_add(TIMER_GROUP_0, TIMER_0, onSampleTick, nullptr, ESP_INTR_FLAG_IRAM);
  timer_start(TIMER_GROUP_0, TIMER_0);
}

static void acquisitionTask(void*) {
  s_acq = xTaskGetCurrentTaskHandle();

  analogReadResolution(12);
  analogSetPinAttenuation(PIN_ECG, ADC_11db);
  analogSetPinAttenuation(PIN_PPG, ADC_11db);
  analogSetPinAttenuation(PIN_EMG, ADC_11db);

  static BiosignalProcessor proc;
  proc.init();
#if BIENSA_SIM_SIGNALS
  static SimSignals sim;
#endif
  uint32_t seq = 0;
  Serial.printf("[ACQ] tarea en core %d, fs=%d Hz, prio=%d\n", xPortGetCoreID(), FS_HZ, (int)uxTaskPriorityGet(nullptr));
  sampling_timer_start();

  for (;;) {
    uint32_t ticks = ulTaskNotifyTake(pdTRUE, pdMS_TO_TICKS(100));   // cuenta ticks acumulados
    if (ticks == 0) { g_stats.acq_timeouts++; continue; }
    if (ticks > 1) { g_stats.adc_missed += ticks - 1; proc.mark_gap(); }
    else {
      uint32_t lat = (uint32_t)(esp_timer_get_time() - s_tick_us);
      if (lat > g_stats.latency_max_us) g_stats.latency_max_us = lat;
    }

    uint16_t e, p, m;
#if BIENSA_SIM_SIGNALS
    sim.hr_bpm = g_sim_hr; sim.emg_burst = g_sim_emg_burst; sim.leadoff = g_sim_leadoff;
    sim.next(e, p, m);
#else
    e = analogRead(PIN_ECG);
    p = analogRead(PIN_PPG);
    m = analogRead(PIN_EMG);
#endif

    WindowOut w;
    if (!proc.push(e, p, m, w)) continue;

    time_t now = time(nullptr);
    bool tv = now > 1700000000;
    Measurement r;
    memset(&r, 0, sizeof(r));
    r.seq = seq++;
    r.boot_id = g_boot_id;
    r.uptime_s = (uint32_t)(esp_timer_get_time() / 1000000ULL);
    r.epoch_s = tv ? (uint32_t)now : 0;
    r.hr_ecg_x10 = w.hr_ecg_x10; r.hr_ppg_x10 = w.hr_ppg_x10;
    r.rr_last_ms = w.rr_last_ms; r.rr_cv_x1000 = w.rr_cv_x1000;
    r.emg_rms = w.emg_rms; r.quality = w.quality; r.beats = w.beats;
    r.flags = w.flags | (tv ? FLAG_TIME_VALID : 0);
    g_stats.windows++;
    g_stats.last_flags = r.flags;
    g_stats.last_hr_x10 = r.hr_ecg_x10;
    g_stats.last_quality = r.quality;

    // Reset de métricas transitorias tras el período de warmup inicial (absorbe bloqueo transitorio de Wi-Fi RF al boot)
    static bool s_warm_cleared = false;
    if (!s_warm_cleared && !(w.flags & FLAG_WARMUP)) {
      s_warm_cleared = true;
      g_stats.adc_missed = 0;
      g_stats.latency_max_us = 0;
    }

    // Nunca bloquear Core 0: si la cola está llena se descarta el registro más antiguo.
    if (xQueueSend(q_meas, &r, 0) != pdTRUE) {
      Measurement old;
      xQueueReceive(q_meas, &old, 0);
      xQueueSend(q_meas, &r, 0);
      g_stats.queue_drops++;
    }
  }
}

void acquisition_start() {
  xTaskCreatePinnedToCore(acquisitionTask, "acq", ACQ_STACK, nullptr, ACQ_PRIO, &g_task_acq, CORE_SENSE);
}
