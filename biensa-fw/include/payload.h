#pragma once
// ============================================================================
//  Biensa - Fase 2 - Serializador JSON v1 (header-only, solo enteros, sin heap)
//  Se prueba en PC (tools/payload_host_test.cpp) contra schema/biensa-payload.schema.json
//  Todas las funciones devuelven la longitud escrita, o -1 si no cabe en el buffer.
// ============================================================================
#include <stdio.h>
#include <stdint.h>
#include "types.h"

static inline int payload_record(char* b, size_t n, const Measurement& m) {
  int w = snprintf(b, n,
      "{\"b\":%lu,\"s\":%lu,\"u\":%lu,\"t\":%lu,\"h\":%u,\"p\":%u,\"rr\":%u,\"cv\":%u,\"e\":%u,\"q\":%u,\"f\":%u}",
      (unsigned long)m.boot_id, (unsigned long)m.seq, (unsigned long)m.uptime_s, (unsigned long)m.epoch_s,
      (unsigned)m.hr_ecg_x10, (unsigned)m.hr_ppg_x10, (unsigned)m.rr_last_ms, (unsigned)m.rr_cv_x1000,
      (unsigned)m.emg_rms, (unsigned)m.quality, (unsigned)m.flags);
  return (w > 0 && (size_t)w < n) ? w : -1;
}

// Lote para tópicos tele y sync. bk < 0 => se omite el campo "bk".
static inline int payload_batch(char* b, size_t n, const Measurement* r, size_t cnt, long bk) {
  if (!cnt || cnt > 16) return -1;
  int w = (bk >= 0) ? snprintf(b, n, "{\"v\":1,\"bk\":%ld,\"r\":[", bk) : snprintf(b, n, "{\"v\":1,\"r\":[");
  if (w <= 0 || (size_t)w >= n) return -1;
  size_t len = (size_t)w;
  for (size_t i = 0; i < cnt; i++) {
    if (i) { if (len + 1 >= n) return -1; b[len++] = ','; }
    int rw = payload_record(b + len, n - len, r[i]);
    if (rw < 0) return -1;
    len += (size_t)rw;
  }
  if (len + 3 > n) return -1;
  b[len++] = ']'; b[len++] = '}'; b[len] = 0;
  return (int)len;
}

// ev: 1 = alerta nueva (flanco de subida), 2 = sigue activa (re-notificación)
static inline int payload_alert(char* b, size_t n, const Measurement& m, int ev) {
  int w = snprintf(b, n,
      "{\"v\":1,\"ev\":%d,\"a\":%u,\"b\":%lu,\"s\":%lu,\"t\":%lu,\"h\":%u,\"q\":%u,\"f\":%u}",
      ev, (unsigned)(m.flags & FLAGS_ALERT_MASK), (unsigned long)m.boot_id, (unsigned long)m.seq,
      (unsigned long)m.epoch_s, (unsigned)m.hr_ecg_x10, (unsigned)m.quality, (unsigned)m.flags);
  return (w > 0 && (size_t)w < n) ? w : -1;
}

// Estado retenido. bk, rssi y bat_mv < 0 (rssi: >= 0) se omiten.
static inline int payload_status_online(char* b, size_t n, const char* fw, uint32_t boot, long bk, int rssi, int bat_mv) {
  int w = snprintf(b, n, "{\"v\":1,\"st\":\"online\",\"fw\":\"%s\",\"b\":%lu", fw, (unsigned long)boot);
  if (w <= 0 || (size_t)w >= n) return -1;
  size_t len = (size_t)w;
  if (bk >= 0)     { w = snprintf(b + len, n - len, ",\"bk\":%ld", bk);      if (w <= 0 || (size_t)w >= n - len) return -1; len += (size_t)w; }
  if (rssi < 0)    { w = snprintf(b + len, n - len, ",\"rssi\":%d", rssi);   if (w <= 0 || (size_t)w >= n - len) return -1; len += (size_t)w; }
  if (bat_mv >= 0) { w = snprintf(b + len, n - len, ",\"bat\":%d", bat_mv);  if (w <= 0 || (size_t)w >= n - len) return -1; len += (size_t)w; }
  if (len + 2 > n) return -1;
  b[len++] = '}'; b[len] = 0;
  return (int)len;
}

// Testamento (LWT) fijo
#define PAYLOAD_STATUS_OFFLINE "{\"v\":1,\"st\":\"offline\"}"
