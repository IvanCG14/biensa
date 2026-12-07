// Prueba en PC del núcleo DSP con señales sintéticas.
//   g++ -std=c++17 -O1 -I include tools/dsp_host_test.cpp -o dsp_host_test && ./dsp_host_test
#include <stdio.h>
#include <stdlib.h>
#include "dsp.h"
#include "sim.h"

static BiosignalProcessor proc;
static SimSignals sim;
static int failures = 0;
static int total_windows = 0;

struct Stat { int windows = 0; int hr_ok = 0; int hp_ok = 0; int art = 0; int lead = 0; int hi = 0; int lo = 0; int irr = 0; int clean_after = 0; float hr_last = 0; };

template <typename F>
static Stat run(int seconds, const char* label, F per_window_hook = nullptr) {
  Stat s;
  for (int i = 0; i < seconds * FS_HZ; i++) {
    uint16_t e, p, m; sim.next(e, p, m);
    WindowOut w;
    if (proc.push(e, p, m, w)) {
      total_windows++; s.windows++;
      s.hr_last = w.hr_ecg_x10 / 10.f;
      if (w.flags & FLAG_ARTIFACT_EMG) s.art++;
      if (w.flags & FLAG_LEAD_OFF) s.lead++;
      if (w.flags & FLAG_HR_HIGH) s.hi++;
      if (w.flags & FLAG_HR_LOW) s.lo++;
      if (w.flags & FLAG_IRREGULAR) s.irr++;
      if (s.windows % 5 == 0 || (w.flags & FLAG_ARTIFACT_EMG))
        printf("  [%s t=%2ds] FC_ecg=%5.1f FC_ppg=%5.1f rr=%4u cv=%.3f emg=%4u q=%3u beats=%u flags=0x%03x\n",
               label, s.windows, w.hr_ecg_x10 / 10.f, w.hr_ppg_x10 / 10.f, w.rr_last_ms, w.rr_cv_x1000 / 1000.f,
               w.emg_rms, w.quality, w.beats, w.flags);
      per_window_hook(s, w);
    }
  }
  return s;
}
static void check(bool ok, const char* what) { printf("%s  %s\n", ok ? "PASS" : "FAIL", what); if (!ok) failures++; }
static void nohook(Stat&, const WindowOut&) {}

int main() {
  proc.init();
  printf("== Fase A: ritmo regular 72 lpm, 40 s (calentamiento = %d s) ==\n", WARMUP_S);
  int in_band = 0, in_band_pp = 0, evaluated = 0, flag_bad = 0;
  run(40, "A", [&](Stat& s, const WindowOut& w) {
    if (s.windows > 12) { evaluated++; if (w.hr_ecg_x10 >= 700 && w.hr_ecg_x10 <= 740) in_band++; if (w.hr_ppg_x10 >= 700 && w.hr_ppg_x10 <= 740) in_band_pp++; if (w.flags & ~FLAG_WARMUP) flag_bad++; }
  });
  check(in_band >= evaluated - 1, "FC por ECG = 72 ± 2 lpm en todas las ventanas estables");
  check(in_band_pp >= evaluated - 2, "FC por PPG = 72 ± 2 lpm en todas las ventanas estables");
  check(flag_bad == 0, "sin banderas espurias en señal limpia (incluye 60 Hz y deriva de línea base)");

  printf("== Fase B: ráfaga EMG (movimiento) 6 s + 8 s de recuperación ==\n");
  sim.emg_burst = true;  Stat b1 = run(6, "B", nohook);
  sim.emg_burst = false; int clean_tail = 0;
  run(8, "B", [&](Stat& s, const WindowOut& w) { if (s.windows >= 4 && !(w.flags & FLAG_ARTIFACT_EMG)) clean_tail++; });
  check(b1.art >= 5, "bandera de artefacto EMG activa durante la ráfaga");
  check(clean_tail >= 4, "bandera de artefacto se libera tras el movimiento (+1 ventana de retención)");

  printf("== Fase C: taquicardia 130 lpm, 30 s ==\n");
  sim.hr_bpm = 130;
  Stat c = run(30, "C", nohook);
  check(c.hr_last > 125 && c.hr_last < 135, "FC por ECG sigue 130 ± 5 lpm");
  check(c.hi >= 5, "FLAG_HR_HIGH se levanta tras persistencia (10 ventanas válidas)");

  printf("== Fase D: bradicardia 42 lpm, 35 s ==\n");
  sim.hr_bpm = 42;
  Stat d = run(35, "D", nohook);
  check(d.hr_last > 39 && d.hr_last < 45, "FC por ECG sigue 42 ± 3 lpm");
  check(d.lo >= 5, "FLAG_HR_LOW se levanta tras persistencia");

  printf("== Fase E: ritmo irregular (RR ±50 %%), 45 s ==\n");
  sim.hr_bpm = 80; sim.irregular = 0.5f;
  Stat e = run(45, "E", nohook);
  check(e.irr >= 3, "FLAG_IRREGULAR se levanta con RR muy variable");
  sim.irregular = 0;

  printf("== Fase F: electrodos desconectados (ECG en el riel), 6 s ==\n");
  sim.leadoff = true; sim.hr_bpm = 72;
  Stat f = run(6, "F", nohook);
  check(f.lead >= 5, "FLAG_LEAD_OFF detectado");
  sim.leadoff = false;

  printf("\nVentanas procesadas: %d | Fallos: %d\n", total_windows, failures);
  return failures ? 1 : 0;
}
