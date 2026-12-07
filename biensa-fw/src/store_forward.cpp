// ============================================================================
//  Biensa - Fase 1 - Store & Forward (Core 1)
//
//  - Registros de 32 B cifrados con AES-256-GCM (IV único = boot_id || contador).
//  - Log de solo-anexado en segmentos /sf/sNNNNNN.bin (256 registros c/u).
//  - Búfer de RAM (cifrado) y volcado por lotes -> menos paradas de caché de flash.
//  - Cursor persistente: tras un reinicio solo se reenvía lo no confirmado.
//  - Sin espacio: se borra el segmento más antiguo (buffer circular) y se contabiliza.
//  - Entrega "al menos una vez": el backend deduplica por (device, boot_id, seq).
// ============================================================================
#include "app.h"
#include <LittleFS.h>
#include <Preferences.h>
#include <mbedtls/gcm.h>
#include <esp_system.h>

#define SF_DIR         "/sf"
#define SF_CURSOR_PATH "/sf/cursor"

uint32_t g_boot_id = 0;

static uint8_t  s_key[32];
static mbedtls_gcm_context s_gcm;
static uint64_t s_ctr = 0;                         // contador de registros (parte del IV)
static uint8_t  s_stage[SF_FLUSH_N][SF_REC_BYTES]; // registros ya cifrados, pendientes de flash
static uint8_t  s_stage_n = 0;
static uint32_t s_head = 0, s_tail = 0;            // índices de segmento (escritura / lectura)
static uint32_t s_cursor = 0;                      // registros ya confirmados en el segmento 'tail'
static size_t   s_backlog = 0;                     // pendientes totales (flash + RAM)
static bool     s_ready = false;

static void seg_path(uint32_t i, char* out, size_t n) { snprintf(out, n, SF_DIR "/s%06lu.bin", (unsigned long)i); }

// ---- Clave -----------------------------------------------------------------------------
// PRODUCCIÓN: la clave se aprovisiona en fábrica en NVS cifrada + Flash Encryption + Secure Boot.
static bool load_key(Preferences& p) {
  if (p.getBytesLength("aes_key") == 32) { p.getBytes("aes_key", s_key, 32); return true; }
#if BIENSA_DEV_MODE
  esp_fill_random(s_key, 32);
  p.putBytes("aes_key", s_key, 32);
  Serial.println("[SF] AVISO DEV: clave AES aleatoria guardada en NVS (sin flash-encryption NO es segura)");
  return true;
#else
  return false;
#endif
}

// ---- Cifrado de registro ---------------------------------------------------------------
static bool encrypt_rec(const Measurement& m, uint8_t* rec) {
  uint8_t iv[12];
  uint64_t c = s_ctr++;
  memcpy(iv, &g_boot_id, 4);
  memcpy(iv + 4, &c, 8);
  memcpy(rec, iv, 12);
  return mbedtls_gcm_crypt_and_tag(&s_gcm, MBEDTLS_GCM_ENCRYPT, sizeof(Measurement), iv, 12,
                                   (const uint8_t*)DEVICE_ID, strlen(DEVICE_ID),
                                   (const uint8_t*)&m, rec + 12, 16, rec + 12 + sizeof(Measurement)) == 0;
}
static bool decrypt_rec(const uint8_t* rec, Measurement* out) {
  return mbedtls_gcm_auth_decrypt(&s_gcm, sizeof(Measurement), rec, 12,
                                  (const uint8_t*)DEVICE_ID, strlen(DEVICE_ID),
                                  rec + 12 + sizeof(Measurement), 16, rec + 12, (uint8_t*)out) == 0;
}

// ---- Cursor -----------------------------------------------------------------------------
static void persist_cursor_locked() {
  File f = LittleFS.open(SF_CURSOR_PATH, "w");
  if (!f) return;
  uint32_t v[2] = {s_tail, s_cursor};
  f.write((const uint8_t*)v, sizeof v);
  f.close();
}
static void load_cursor() {
  if (!LittleFS.exists(SF_CURSOR_PATH)) return;
  File f = LittleFS.open(SF_CURSOR_PATH, "r");
  if (!f) return;
  uint32_t v[2] = {0, 0};
  if (f.size() == sizeof v && f.read((uint8_t*)v, sizeof v) == sizeof v && v[0] == s_tail) s_cursor = v[1];
  f.close();
}

size_t sf_free_bytes() { return LittleFS.totalBytes() - LittleFS.usedBytes(); }

// ---- Borrado circular --------------------------------------------------------------------
static void drop_oldest_locked() {
  if (s_tail == s_head) s_head++;                  // el segmento en escritura era el más antiguo: se cierra
  char p[40]; seg_path(s_tail, p, sizeof p);
  size_t recs = 0;
  if (LittleFS.exists(p)) {
    File f = LittleFS.open(p, "r"); recs = f.size() / SF_REC_BYTES; f.close();
    LittleFS.remove(p);
  }
  size_t lost = recs > s_cursor ? recs - s_cursor : 0;
  s_backlog = s_backlog > lost ? s_backlog - lost : 0;
  g_stats.sf_dropped += lost;
  s_tail++; s_cursor = 0;
  persist_cursor_locked();
}
static void make_room_locked(size_t bytes) {
  for (int guard = 0; guard < 16 && sf_free_bytes() < SF_MIN_FREE_BYTES + bytes; guard++) drop_oldest_locked();
}

// ---- Volcado RAM -> flash ----------------------------------------------------------------
static bool flush_locked() {
  if (!s_stage_n) return true;
  size_t bytes = (size_t)s_stage_n * SF_REC_BYTES;
  make_room_locked(bytes);
  char p[40]; seg_path(s_head, p, sizeof p);
  size_t cur = 0;
  if (LittleFS.exists(p)) { File f = LittleFS.open(p, "r"); cur = f.size(); f.close(); }
  if (cur >= (size_t)SF_SEG_RECORDS * SF_REC_BYTES) { s_head++; seg_path(s_head, p, sizeof p); }
  File f = LittleFS.open(p, "a");
  if (!f) return false;
  size_t w = f.write(&s_stage[0][0], bytes);
  f.close();
  if (w != bytes) {                                // escritura parcial: aislar el segmento dañado
    s_head++;
    return false;                                  // el lote sigue en RAM y se reintenta
  }
  s_stage_n = 0;
  return true;
}

// ---- API pública ---------------------------------------------------------------------------
bool sf_init() {
  Preferences p;
  if (!p.begin("biensa", false)) return false;
  g_boot_id = p.getUInt("boot", 0) + 1;
  p.putUInt("boot", g_boot_id);
  bool key_ok = load_key(p);
  p.end();
  if (!key_ok) { Serial.println("[SF] sin clave AES aprovisionada"); return false; }

  mbedtls_gcm_init(&s_gcm);
  if (mbedtls_gcm_setkey(&s_gcm, MBEDTLS_CIPHER_ID_AES, s_key, 256) != 0) return false;
  if (!LittleFS.begin(true)) { Serial.println("[SF] LittleFS no monta"); return false; }
  if (!LittleFS.exists(SF_DIR)) LittleFS.mkdir(SF_DIR);

  // Recorrer segmentos existentes (arranque tras corte de energía / reinicio)
  uint32_t mn = UINT32_MAX, mx = 0; size_t total_recs = 0; bool any = false;
  File dir = LittleFS.open(SF_DIR);
  if (dir) {
    for (File f = dir.openNextFile(); f; f = dir.openNextFile()) {
      const char* nm = strrchr(f.name(), '/'); nm = nm ? nm + 1 : f.name();
      unsigned idx;
      if (sscanf(nm, "s%06u.bin", &idx) == 1) {
        any = true; if (idx < mn) mn = idx; if (idx > mx) mx = idx;
        total_recs += f.size() / SF_REC_BYTES;
      }
    }
  }
  s_tail = any ? mn : 0; s_head = any ? mx : 0;
  s_cursor = 0; load_cursor();
  s_backlog = total_recs > s_cursor ? total_recs - s_cursor : 0;
  s_ready = true;
  Serial.printf("[SF] listo | boot_id=%lu | segmentos %lu..%lu | pendientes=%u | libre=%uKB\n",
                (unsigned long)g_boot_id, (unsigned long)s_tail, (unsigned long)s_head, (unsigned)s_backlog,
                (unsigned)(sf_free_bytes() / 1024));
  return true;
}

bool sf_append(const Measurement& m) {
  if (!s_ready) return false;
  xSemaphoreTake(mtx_fs, portMAX_DELAY);
  bool ok = encrypt_rec(m, s_stage[s_stage_n]);
  if (ok) {
    s_stage_n++; s_backlog++; g_stats.sf_stored++;
    if (s_stage_n >= SF_FLUSH_N) ok = flush_locked();
  }
  xSemaphoreGive(mtx_fs);
  return ok;
}

bool sf_flush() {
  if (!s_ready) return false;
  xSemaphoreTake(mtx_fs, portMAX_DELAY);
  bool ok = flush_locked();
  xSemaphoreGive(mtx_fs);
  return ok;
}

size_t sf_backlog() { return s_backlog; }

// Lee hasta 'max' registros del segmento más antiguo. 'consumed' = registros crudos recorridos.
size_t sf_read_batch(Measurement* out, size_t max, size_t* consumed) {
  *consumed = 0;
  if (!s_ready) return 0;
  xSemaphoreTake(mtx_fs, portMAX_DELAY);
  size_t n = 0;
  char p[40]; seg_path(s_tail, p, sizeof p);
  File f = LittleFS.open(p, "r");
  if (!f) {                                        // segmento inexistente
    if (s_tail < s_head) { s_tail++; s_cursor = 0; persist_cursor_locked(); }
    else s_backlog = s_stage_n;                    // contador desincronizado: re-sincronizar
    xSemaphoreGive(mtx_fs);
    return 0;
  }
  size_t total = f.size() / SF_REC_BYTES;
  if (s_cursor >= total) {
    f.close();
    if (s_tail < s_head) { LittleFS.remove(p); s_tail++; s_cursor = 0; persist_cursor_locked(); }
    else s_backlog = s_stage_n;
    xSemaphoreGive(mtx_fs);
    return 0;
  }
  f.seek((size_t)s_cursor * SF_REC_BYTES);
  uint8_t rec[SF_REC_BYTES];
  while (*consumed < max && s_cursor + *consumed < total) {
    if (f.read(rec, SF_REC_BYTES) != SF_REC_BYTES) break;
    (*consumed)++;
    if (decrypt_rec(rec, &out[n])) n++; else g_stats.sf_corrupt++;
  }
  f.close();
  xSemaphoreGive(mtx_fs);
  return n;
}

void sf_commit(size_t consumed) {
  if (!s_ready || !consumed) return;
  xSemaphoreTake(mtx_fs, portMAX_DELAY);
  s_cursor += consumed;
  s_backlog = s_backlog > consumed ? s_backlog - consumed : 0;
  char p[40]; seg_path(s_tail, p, sizeof p);
  File f = LittleFS.open(p, "r");
  size_t total = f ? f.size() / SF_REC_BYTES : 0;
  if (f) f.close();
  if (s_cursor >= total && s_tail < s_head) {      // segmento totalmente confirmado: liberar espacio
    LittleFS.remove(p); s_tail++; s_cursor = 0;
  }
  persist_cursor_locked();
  xSemaphoreGive(mtx_fs);
}
