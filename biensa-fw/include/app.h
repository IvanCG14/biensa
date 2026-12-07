#pragma once
// ============================================================================
//  Biensa - Fase 1 - Declaraciones compartidas del firmware (FreeRTOS)
// ============================================================================
#include <Arduino.h>
#include <freertos/FreeRTOS.h>
#include <freertos/task.h>
#include <freertos/queue.h>
#include <freertos/semphr.h>
#include <freertos/event_groups.h>
#include "config.h"
#include "types.h"

// ---- Primitivas de sincronización entre núcleos -----------------------------------
extern QueueHandle_t      q_meas;   // Core 0 -> Core 1 : registros Measurement (copia por valor)
extern SemaphoreHandle_t  mtx_fs;   // exclusión mutua sobre LittleFS + estado del Store&Forward
extern EventGroupHandle_t ev_net;   // estado de enlace (Core 1 / tareas de red)

constexpr EventBits_t EV_WIFI_UP = BIT0;
constexpr EventBits_t EV_MQTT_UP = BIT1;
constexpr EventBits_t EV_ACK     = BIT2;   // llegó algún PUBACK

// ---- Estadísticas para verificación (se imprimen por Serial) --------------------------
struct Stats {
  volatile uint32_t windows = 0;        // ventanas generadas por Core 0
  volatile uint32_t adc_missed = 0;     // ticks de muestreo perdidos
  volatile uint32_t acq_timeouts = 0;   // el timer dejó de notificar
  volatile uint32_t latency_max_us = 0; // máx. latencia ISR -> tarea
  volatile uint32_t queue_drops = 0;    // registros descartados por cola llena
  volatile uint32_t live_sent = 0;      // publicados en vivo
  volatile uint32_t sf_stored = 0;      // guardados en Store&Forward
  volatile uint32_t sf_dropped = 0;     // borrados por falta de espacio (circular)
  volatile uint32_t sf_corrupt = 0;     // registros con tag GCM inválido
  volatile uint32_t sync_sent = 0;      // registros sincronizados desde flash
  volatile uint32_t sync_timeouts = 0;  // ráfagas sin PUBACK
  volatile uint16_t last_flags = 0;     // banderas de la última ventana
  volatile uint16_t last_hr_x10 = 0;    // FC última ventana x10
  volatile uint8_t  last_quality = 0;   // calidad última ventana
};
extern Stats g_stats;

// ---- Banderas de simulación / pruebas (control por Serial) --------------------------
extern volatile bool  g_force_offline;  // simula pérdida de Wi-Fi
extern volatile bool  g_sim_emg_burst;  // simula movimiento
extern volatile float g_sim_hr;         // FC simulada
extern volatile bool  g_sim_leadoff;

extern TaskHandle_t g_task_acq;
extern TaskHandle_t g_task_net;
extern uint32_t     g_boot_id;

// ---- Módulos ---------------------------------------------------------------------------
void acquisition_start();      // crea la tarea fijada al Core 0
void connectivity_start();     // crea la tarea fijada al Core 1

bool   sf_init();                                   // LittleFS + clave AES + contadores
bool   sf_append(const Measurement& m);             // cifra y encola en RAM; vuelca a flash por lotes
bool   sf_flush();                                  // fuerza el volcado de RAM a flash
size_t sf_read_batch(Measurement* out, size_t max, size_t* consumed);
void   sf_commit(size_t consumed);                  // confirma lectura tras PUBACK
size_t sf_backlog();                                // registros pendientes (flash + RAM)
size_t sf_free_bytes();
