// Genera ejemplos de cada payload con el serializador real del firmware.
//   g++ -std=c++17 -I include tools/payload_host_test.cpp -o payload_host_test && ./payload_host_test > /tmp/payloads.tsv
// Cada línea: TIPO<TAB>JSON   (luego tools/validate_payloads.py los valida contra el JSON Schema)
#include <stdio.h>
#include <string.h>
#include "payload.h"

static Measurement mk(uint32_t s, uint16_t hr, uint16_t flags) {
  Measurement m; memset(&m, 0, sizeof m);
  m.seq = s; m.boot_id = 4294967290u; m.uptime_s = 100000 + s; m.epoch_s = 1893456000u + s;   // valores grandes a propósito
  m.hr_ecg_x10 = hr; m.hr_ppg_x10 = hr; m.rr_last_ms = 832; m.rr_cv_x1000 = 24; m.emg_rms = 6; m.quality = 100; m.flags = flags;
  return m;
}

int main() {
  char buf[1800]; int w;
  Measurement r[8];
  for (int i = 0; i < 8; i++) r[i] = mk(i, 721, i == 3 ? FLAG_ARTIFACT_EMG | FLAG_STORED_OFFLINE : FLAG_TIME_VALID);

  w = payload_batch(buf, sizeof buf, r, 1, -1);  printf("tele\t%s\n", w > 0 ? buf : "ERROR");
  w = payload_batch(buf, sizeof buf, r, 8, 1234); printf("sync\t%s\n", w > 0 ? buf : "ERROR");
  fprintf(stderr, "bytes: tele(1 reg)=%d  sync(8 reg)=%d\n", payload_batch(buf, sizeof buf, r, 1, -1), payload_batch(buf, sizeof buf, r, 8, 1234));

  Measurement a = mk(77, 1310, FLAG_HR_HIGH | FLAG_TIME_VALID);
  w = payload_alert(buf, sizeof buf, a, 1); printf("alert\t%s\n", w > 0 ? buf : "ERROR");
  w = payload_alert(buf, sizeof buf, a, 2); printf("alert\t%s\n", w > 0 ? buf : "ERROR");
  w = payload_status_online(buf, sizeof buf, "1.0.0", 7, 0, -61, 3921);   printf("status\t%s\n", w > 0 ? buf : "ERROR");
  w = payload_status_online(buf, sizeof buf, "1.0.0", 7, -1, 0, -1);      printf("status\t%s\n", w > 0 ? buf : "ERROR");
  printf("status\t%s\n", PAYLOAD_STATUS_OFFLINE);

  // Truncamiento controlado: un buffer pequeño debe devolver -1, nunca desbordar
  char tiny[40];
  w = payload_batch(tiny, sizeof tiny, r, 2, -1);
  fprintf(stderr, "buffer pequeño -> %d (esperado -1)\n", w);
  return w == -1 ? 0 : 1;
}
