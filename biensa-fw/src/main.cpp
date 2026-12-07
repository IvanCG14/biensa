// ============================================================================
//  Biensa - Fase 1 - main: crea primitivas, arranca tareas, consola de pruebas
// ============================================================================
#include "app.h"
#include <WiFi.h>

QueueHandle_t      q_meas = nullptr;
SemaphoreHandle_t  mtx_fs = nullptr;
EventGroupHandle_t ev_net = nullptr;
Stats              g_stats;
volatile bool      g_force_offline = false;
TaskHandle_t       g_task_acq = nullptr;
TaskHandle_t       g_task_net = nullptr;

static void print_stats() {
  uint16_t f = g_stats.last_flags;
  char flg_str[64] = "";
  if (f & FLAG_WARMUP) strcat(flg_str, "WARM ");
  if (f & FLAG_ARTIFACT_EMG) strcat(flg_str, "EMG ");
  if (f & FLAG_LEAD_OFF) strcat(flg_str, "LEADOFF ");
  if (f & FLAG_HR_HIGH) strcat(flg_str, "HR_HI ");
  if (f & FLAG_HR_LOW) strcat(flg_str, "HR_LO ");
  if (f & FLAG_IRREGULAR) strcat(flg_str, "IRR ");
  if (f & FLAG_ADC_GAP) strcat(flg_str, "GAP ");

  Serial.printf("[STAT] up=%lus win=%lu missed=%lu lat_max=%luus qdrop=%lu | live=%lu stored=%lu synced=%lu "
                "sf_dropped=%lu corrupt=%lu backlog=%u free=%uKB | heap=%u min=%u | hwm acq=%u net=%u | link=%s | hr=%.1f q=%u f=0x%04X [%s]\n",
                (unsigned long)(millis() / 1000), (unsigned long)g_stats.windows, (unsigned long)g_stats.adc_missed,
                (unsigned long)g_stats.latency_max_us, (unsigned long)g_stats.queue_drops,
                (unsigned long)g_stats.live_sent, (unsigned long)g_stats.sf_stored, (unsigned long)g_stats.sync_sent,
                (unsigned long)g_stats.sf_dropped, (unsigned long)g_stats.sf_corrupt,
                (unsigned)sf_backlog(), (unsigned)(sf_free_bytes() / 1024),
                (unsigned)ESP.getFreeHeap(), (unsigned)ESP.getMinFreeHeap(),
                (unsigned)uxTaskGetStackHighWaterMark(g_task_acq), (unsigned)uxTaskGetStackHighWaterMark(g_task_net),
                (xEventGroupGetBits(ev_net) & EV_MQTT_UP) ? "MQTT" : ((xEventGroupGetBits(ev_net) & EV_WIFI_UP) ? "WIFI" : "OFF"),
                (float)g_stats.last_hr_x10 / 10.0f, (unsigned)g_stats.last_quality, f, flg_str);
}

// Comandos por Serial (115200): off | on | stats | emg | hr <n> | lead
static void handle_serial() {
  if (!Serial.available()) return;
  String s = Serial.readStringUntil('\n'); s.trim();
  if (s == "off")        { g_force_offline = true;  Serial.println("[CMD] Wi-Fi forzado OFFLINE"); }
  else if (s == "on")    { g_force_offline = false; Serial.println("[CMD] Wi-Fi permitido"); }
  else if (s == "stats") { print_stats(); }
  else if (s == "emg")   { g_sim_emg_burst = !g_sim_emg_burst; Serial.printf("[CMD] rafaga EMG simulada: %d\n", g_sim_emg_burst); }
  else if (s == "lead")  { g_sim_leadoff = !g_sim_leadoff; Serial.printf("[CMD] lead-off simulado: %d\n", g_sim_leadoff); }
  else if (s.startsWith("hr ")) { g_sim_hr = s.substring(3).toFloat(); Serial.printf("[CMD] FC simulada: %.0f\n", g_sim_hr); }
  else if (s.length())   { Serial.println("[CMD] comandos: off | on | stats | emg | lead | hr <n>"); }
}

void setup() {
  Serial.begin(115200);
  delay(300);
  Serial.printf("\n=== Biensa fase 1 | %s | core principal=%d ===\n", DEVICE_ID, xPortGetCoreID());

  q_meas = xQueueCreate(Q_MEAS_LEN, sizeof(Measurement));
  mtx_fs = xSemaphoreCreateMutex();
  ev_net = xEventGroupCreate();
  configASSERT(q_meas && mtx_fs && ev_net);

  if (!sf_init()) Serial.println("[SF] ERROR: Store&Forward no disponible (sin clave o sin FS). Solo se enviara en vivo.");

  acquisition_start();   // Core 0
  connectivity_start();  // Core 1
}

void loop() {
  static uint32_t t_stat = 0;
  handle_serial();
  if (millis() - t_stat >= 5000) { t_stat = millis(); print_stats(); }
  vTaskDelay(pdMS_TO_TICKS(50));
}
