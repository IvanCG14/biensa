// ============================================================================
//  Biensa - Fase 1 - CORE 1: Wi-Fi + MQTT (esp-mqtt, QoS 1) + decisión online/offline
//
//  Flujo por registro (llega por xQueue desde Core 0):
//    enlace OK  -> publica en vivo (QoS1) y lo anota en la ventana "en vuelo" hasta recibir PUBACK
//    enlace KO  -> Store&Forward (cifrado, LittleFS)
//    PUBACK no llega en 5 s / se cae el enlace -> lo "en vuelo" se vuelca a Store&Forward
//    enlace OK + backlog -> sincroniza por ráfagas de 8 registros, borrando solo tras PUBACK
//
//  Tópicos y JSON: protocolo v1 definitivo (payload.h, config.h; especificación en biensa-broker/README.md).
// ============================================================================
#include "app.h"
#include "payload.h"
#include "secrets.h"
#include <WiFi.h>
#include <mqtt_client.h>
#include <esp_timer.h>
#include <time.h>

static esp_mqtt_client_handle_t s_mqtt = nullptr;
static bool s_mqtt_started = false;
static volatile bool s_need_spill = false;

// ---- Registros "en vuelo" (publicados, aún sin PUBACK) ----------------------------------------
struct Inflight { int id; uint32_t t_ms; Measurement m; };
static Inflight s_inf[INFLIGHT_N];
static SemaphoreHandle_t s_inf_mtx;

// Anillo de PUBACK recibidos (el evento puede llegar antes de que el emisor empiece a esperar)
static volatile int s_acks[16];
static volatile uint8_t s_ack_head = 0;
static void ack_note(int id) { s_acks[s_ack_head & 15] = id; s_ack_head++; }
static bool ack_seen(int id) { for (int i = 0; i < 16; i++) if (s_acks[i] == id) return true; return false; }

static void store_offline(Measurement m) { m.flags |= FLAG_STORED_OFFLINE; sf_append(m); }

static void inf_ack(int id) {
  xSemaphoreTake(s_inf_mtx, portMAX_DELAY);
  for (int i = 0; i < INFLIGHT_N; i++) if (s_inf[i].id == id) s_inf[i].id = 0;
  xSemaphoreGive(s_inf_mtx);
}
static void inf_spill(bool only_stale) {
  xSemaphoreTake(s_inf_mtx, portMAX_DELAY);
  uint32_t now = millis();
  for (int i = 0; i < INFLIGHT_N; i++) {
    if (s_inf[i].id && (!only_stale || now - s_inf[i].t_ms > INFLIGHT_TIMEOUT_MS)) {
      Measurement m = s_inf[i].m; s_inf[i].id = 0;
      store_offline(m);
    }
  }
  xSemaphoreGive(s_inf_mtx);
}
static bool inf_add(int id, const Measurement& m) {
  bool ok = false;
  xSemaphoreTake(s_inf_mtx, portMAX_DELAY);
  for (int i = 0; i < INFLIGHT_N; i++) if (!s_inf[i].id) { s_inf[i] = {id, millis(), m}; ok = true; break; }
  xSemaphoreGive(s_inf_mtx);
  return ok;
}

static bool link_ok() { return (xEventGroupGetBits(ev_net) & EV_MQTT_UP) && !g_force_offline; }

// Los payloads se serializan con payload.h (protocolo v1). La identidad del dispositivo va
// SOLO en el tópico; el broker la fuerza con la ACL (pattern ... %u).

// ---- Eventos ------------------------------------------------------------------------------------
static void mqtt_evt(void*, esp_event_base_t, int32_t id, void* data) {
  auto ev = (esp_mqtt_event_handle_t)data;
  switch ((esp_mqtt_event_id_t)id) {
    case MQTT_EVENT_CONNECTED:
      xEventGroupSetBits(ev_net, EV_MQTT_UP);
      {
        char st[160];
        int sl = payload_status_online(st, sizeof st, FW_VERSION, g_boot_id, (long)sf_backlog(), WiFi.RSSI(), -1);
        if (sl > 0) esp_mqtt_client_publish(s_mqtt, TOPIC_STATUS, st, sl, 1, 1);   // QoS1, retenido
      }
      Serial.println("[NET] MQTT conectado exitosamente");
      break;
    case MQTT_EVENT_DISCONNECTED:
      xEventGroupClearBits(ev_net, EV_MQTT_UP);
      s_need_spill = true;
      Serial.println("[NET] MQTT desconectado");
      break;
    case MQTT_EVENT_BEFORE_CONNECT:
      Serial.println("[NET] MQTT intentando handshake...");
      break;
    case MQTT_EVENT_ERROR:
      Serial.printf("[NET] MQTT evento de error (tipo=%d)\n", ev->error_handle ? ev->error_handle->error_type : -1);
      break;
    case MQTT_EVENT_PUBLISHED:
      ack_note(ev->msg_id);
      inf_ack(ev->msg_id);
      xEventGroupSetBits(ev_net, EV_ACK);
      break;
    default: break;
  }
}

static void on_wifi(arduino_event_id_t ev) {
  if (ev == ARDUINO_EVENT_WIFI_STA_GOT_IP) {
    xEventGroupSetBits(ev_net, EV_WIFI_UP);
    configTime(0, 0, NTP_SERVER);                  // hora SOLO si hay internet (ver pregunta sobre RTC)
    Serial.printf("[NET] Wi-Fi OK, IP=%s\n", WiFi.localIP().toString().c_str());
    if (!s_mqtt_started && s_mqtt) {
      Serial.printf("[NET] Arrancando MQTT client hacia %s ...\n", MQTT_URI);
      esp_mqtt_client_start(s_mqtt);
      s_mqtt_started = true;
    }
  } else if (ev == ARDUINO_EVENT_WIFI_STA_DISCONNECTED) {
    xEventGroupClearBits(ev_net, EV_WIFI_UP | EV_MQTT_UP);
    s_need_spill = true;
  }
}

static void net_init() {
  s_inf_mtx = xSemaphoreCreateMutex();
  memset(s_inf, 0, sizeof s_inf);

  static esp_mqtt_client_config_t cfg;
  memset(&cfg, 0, sizeof cfg);
  cfg.uri = MQTT_URI;
  cfg.client_id = DEVICE_ID;
  cfg.username = MQTT_USER;
  cfg.password = MQTT_PASS;
  cfg.cert_pem = (strncmp(MQTT_URI, "mqtts://", 8) == 0 && strlen(MQTT_CA_PEM) > 0) ? MQTT_CA_PEM : nullptr;
  cfg.keepalive = MQTT_KEEPALIVE_S;
  cfg.buffer_size = 2048;
  cfg.task_stack = 6144;
  cfg.lwt_topic = TOPIC_STATUS;
  cfg.lwt_msg = PAYLOAD_STATUS_OFFLINE; cfg.lwt_msg_len = sizeof(PAYLOAD_STATUS_OFFLINE) - 1; cfg.lwt_qos = 1; cfg.lwt_retain = 1;
  cfg.disable_clean_session = false;               // sesión limpia: no hay nada que recibir mientras estamos offline
  s_mqtt = esp_mqtt_client_init(&cfg);
  if (!s_mqtt) {
    Serial.println("[NET] ERROR CRITICO: esp_mqtt_client_init retorno NULL!");
  } else {
    Serial.printf("[NET] esp_mqtt_client_init OK para %s\n", MQTT_URI);
    esp_mqtt_client_register_event(s_mqtt, MQTT_EVENT_ANY, mqtt_evt, nullptr);
  }

  WiFi.mode(WIFI_STA);
  WiFi.setAutoReconnect(true);
  WiFi.onEvent(on_wifi);
  WiFi.begin(WIFI_SSID, WIFI_PASS);
}

// ---- Publicación en vivo -------------------------------------------------------------------------
static void publish_live(const Measurement& m) {
  if (!link_ok()) { store_offline(m); return; }
  char js[256];
  int len = payload_batch(js, sizeof js, &m, 1, -1);
  int id = len > 0 ? esp_mqtt_client_publish(s_mqtt, TOPIC_TELE, js, len, 1, 0) : -1;
  if (id > 0) {
    g_stats.live_sent++;
    if (!inf_add(id, m)) { inf_spill(false); store_offline(m); }   // sin hueco = enlace probablemente muerto
  } else {
    store_offline(m);
  }

  // Alerta: solo en el flanco de subida y re-aviso cada ALERT_RENOTIFY_MS (no 1 mensaje/s).
  static uint16_t prev = 0; static uint32_t t_alert = 0;
  uint16_t a = m.flags & FLAGS_ALERT_MASK;
  if (a) {
    bool rising = (a & ~prev) != 0;
    if (rising || millis() - t_alert >= ALERT_RENOTIFY_MS) {
      int al = payload_alert(js, sizeof js, m, rising ? 1 : 2);
      if (al > 0) {
        esp_mqtt_client_publish(s_mqtt, TOPIC_ALERT, js, al, 1, 0);
        t_alert = millis();
        Serial.printf("[ALERT] Alerta emitida: a=0x%04X (%s), hr=%.1f\n",
                      a, (a & FLAG_HR_HIGH) ? "HR_HIGH" : ((a & FLAG_HR_LOW) ? "HR_LOW" : "IRREGULAR"),
                      (float)m.hr_ecg_x10 / 10.0f);
      }
    }
  }
  prev = a;
}

// ---- Sincronización por ráfagas ----------------------------------------------------------------------
static char s_json[1800];
static void sync_batch() {
  sf_flush();
  static Measurement recs[SYNC_BATCH];
  size_t consumed = 0;
  size_t n = sf_read_batch(recs, SYNC_BATCH, &consumed);
  if (!consumed) return;
  if (!n) { sf_commit(consumed); return; }         // todo corrupto: descartar

  long remaining = (long)sf_backlog() - (long)consumed;   // lo que quedará tras confirmar este lote
  int len = payload_batch(s_json, sizeof s_json, recs, n, remaining > 0 ? remaining : 0);
  if (len <= 0) return;                                    // no cabe: se reintenta con el mismo contenido

  int id = esp_mqtt_client_publish(s_mqtt, TOPIC_SYNC, s_json, len, 1, 0);
  if (id <= 0) { g_stats.sync_timeouts++; return; }
  uint32_t t0 = millis();
  bool acked = false;
  while (millis() - t0 < SYNC_ACK_TIMEOUT_MS) {
    if (ack_seen(id)) { acked = true; break; }
    if (!link_ok()) break;
    xEventGroupWaitBits(ev_net, EV_ACK, pdTRUE, pdFALSE, pdMS_TO_TICKS(100));
  }
  if (acked) { sf_commit(consumed); g_stats.sync_sent += n; }
  else g_stats.sync_timeouts++;                    // no se borra nada: se reenvía (duplicados los filtra el backend)
}

// ---- Tarea del Core 1 -------------------------------------------------------------------------------------
static void connectivityTask(void*) {
  Serial.printf("[NET] tarea en core %d\n", xPortGetCoreID());
  net_init();
  bool prev_force = false;
  uint32_t last_sync = 0;
  Measurement m;

  for (;;) {
    if (xQueueReceive(q_meas, &m, pdMS_TO_TICKS(200)) == pdTRUE) {
      do { publish_live(m); } while (xQueueReceive(q_meas, &m, 0) == pdTRUE);
    }

    if (g_force_offline != prev_force) {           // simulación de corte de Wi-Fi (consola Serial)
      prev_force = g_force_offline;
      if (g_force_offline) {
        WiFi.setAutoReconnect(false); WiFi.disconnect(false);
        xEventGroupClearBits(ev_net, EV_WIFI_UP | EV_MQTT_UP); s_need_spill = true;
      } else {
        WiFi.setAutoReconnect(true); WiFi.reconnect();
      }
    }

    inf_spill(true);                               // PUBACK vencidos -> a flash
    if (s_need_spill) { s_need_spill = false; inf_spill(false); }

    if (link_ok() && sf_backlog() > 0 && millis() - last_sync >= SYNC_MIN_GAP_MS) {
      sync_batch();
      last_sync = millis();
    }
  }
}

void connectivity_start() {
  xTaskCreatePinnedToCore(connectivityTask, "net", NET_STACK, nullptr, NET_PRIO, &g_task_net, CORE_NET);
}
