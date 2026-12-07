#pragma once
// ============================================================================
//  Biensa - Fase 1 - Núcleo DSP (header-only, SIN dependencias de hardware)
//  Se ejecuta en Core 0 y también se prueba en el PC (tools/dsp_host_test.cpp).
// ============================================================================
#include <stdint.h>
#include <string.h>
#include <math.h>
#include "config.h"
#include "types.h"

static constexpr float kPi = 3.14159265358979f;

// ---- Filtro biquad (forma directa II transpuesta), diseño RBJ ----------------
struct Biquad {
  float b0 = 1, b1 = 0, b2 = 0, a1 = 0, a2 = 0, z1 = 0, z2 = 0;
  float process(float x) {
    float y = b0 * x + z1;
    z1 = b1 * x - a1 * y + z2;
    z2 = b2 * x - a2 * y;
    return y;
  }
  void set(float nb0, float nb1, float nb2, float a0, float na1, float na2) {
    b0 = nb0 / a0; b1 = nb1 / a0; b2 = nb2 / a0; a1 = na1 / a0; a2 = na2 / a0;
  }
  void lowpass(float fs, float f0, float q = 0.70710678f) {
    float w = 2 * kPi * f0 / fs, c = cosf(w), al = sinf(w) / (2 * q);
    set((1 - c) / 2, 1 - c, (1 - c) / 2, 1 + al, -2 * c, 1 - al);
  }
  void highpass(float fs, float f0, float q = 0.70710678f) {
    float w = 2 * kPi * f0 / fs, c = cosf(w), al = sinf(w) / (2 * q);
    set((1 + c) / 2, -(1 + c), (1 + c) / 2, 1 + al, -2 * c, 1 - al);
  }
  void notch(float fs, float f0, float q = 30.0f) {
    float w = 2 * kPi * f0 / fs, c = cosf(w), al = sinf(w) / (2 * q);
    set(1, -2 * c, 1, 1 + al, -2 * c, 1 - al);
  }
};

// Resta la primera muestra para evitar el escalón de arranque en los pasa-altos
struct DcSeed {
  bool seeded = false; float x0 = 0;
  float apply(float x) { if (!seeded) { seeded = true; x0 = x; } return x - x0; }
};

// ---- Buffer circular de los últimos 8 intervalos (ms) -------------------------
struct IntervalBuf {
  uint16_t v[8]; uint8_t n, head;
  IntervalBuf() { clear(); }
  void clear() { memset(v, 0, sizeof v); n = 0; head = 0; }
  void push(uint16_t x) { v[head] = x; head = (head + 1) & 7; if (n < 8) n++; }
  uint16_t last() const { return n ? v[(head + 7) & 7] : 0; }
  uint16_t median(uint8_t k) const {
    if (k > n) k = n;
    if (!k) return 0;
    uint16_t t[8];
    for (uint8_t i = 0; i < k; i++) t[i] = v[(head + 8 - 1 - i) & 7];
    for (uint8_t i = 1; i < k; i++) {            // inserción
      uint16_t key = t[i]; int j = i - 1;
      while (j >= 0 && t[j] > key) { t[j + 1] = t[j]; j--; }
      t[j + 1] = key;
    }
    return t[k / 2];
  }
  float cv() const {
    if (n < 2) return 0;
    float s = 0; for (uint8_t i = 0; i < n; i++) s += v[i];
    float mean = s / n, var = 0;
    for (uint8_t i = 0; i < n; i++) { float d = v[i] - mean; var += d * d; }
    return mean > 0 ? sqrtf(var / n) / mean : 0;
  }
};

// ---- Detector QRS tipo Pan-Tompkins simplificado --------------------------------
//  derivada 5 puntos -> cuadrado -> integración móvil 150 ms -> umbral adaptativo
//  + periodo refractario. (Sin búsqueda hacia atrás ni discriminación de onda T:
//  se añaden en iteraciones posteriores con datos reales.)
class QrsDetector {
 public:
  static constexpr uint32_t W = (FS_HZ * QRS_MWI_MS) / 1000;
  static constexpr uint32_t REFRACT = (FS_HZ * QRS_REFRACT_MS) / 1000;
  static constexpr uint32_t SETTLE = (FS_HZ * QRS_SETTLE_MS) / 1000;
  static constexpr uint32_t LEARN = (FS_HZ * QRS_LEARN_MS) / 1000;

  void init() { memset(this, 0, sizeof(*this)); }

  // x: ECG filtrado. n: índice de muestra (>=1). rr_ms != 0 si el latido tiene RR válido.
  bool process(float x, uint32_t n, uint16_t& rr_ms) {
    rr_ms = 0;
    h_[4] = h_[3]; h_[3] = h_[2]; h_[2] = h_[1]; h_[1] = h_[0]; h_[0] = x;
    float d = (2 * h_[0] + h_[1] - h_[3] - 2 * h_[4]) * (FS_HZ / 8.0f);
    buf_[bi_] = d * d; bi_ = (bi_ + 1) % W;
    float s = 0; for (uint32_t i = 0; i < W; i++) s += buf_[i];
    float m = s / W;

    bool beat = false;
    if (n <= SETTLE) {
      // transitorio de arranque: se ignora
    } else if (n <= SETTLE + LEARN) {
      if (m > maxv_) maxv_ = m;
      if (n == SETTLE + LEARN) { spki_ = 0.5f * maxv_; npki_ = 0.05f * maxv_; thr_ = npki_ + 0.25f * (spki_ - npki_); }
    } else {
      if (m1_ > m2_ && m1_ >= m) {                // máximo local en la muestra anterior
        uint32_t pn = n - 1;
        if (m1_ > thr_) {
          if (!have_ || pn - last_n_ >= REFRACT) {
            if (have_) {
              uint32_t rr = (pn - last_n_) * 1000u / FS_HZ;
              if (rr >= RR_MIN_MS && rr <= RR_MAX_MS) rr_ms = (uint16_t)rr;
            }
            last_n_ = pn; have_ = true; beat = true;
            spki_ = 0.125f * m1_ + 0.875f * spki_;
          }
        } else {
          npki_ = 0.125f * m1_ + 0.875f * npki_;
        }
        thr_ = npki_ + 0.25f * (spki_ - npki_);
      }
      // recuperación: si no hay latidos en 2.5 s el umbral estaba demasiado alto
      if (n - chk_n_ >= FS_HZ) {
        chk_n_ = n;
        if (n - last_n_ > (uint32_t)(2.5f * FS_HZ)) { spki_ *= 0.7f; thr_ = npki_ + 0.25f * (spki_ - npki_); }
      }
    }
    m2_ = m1_; m1_ = m;
    return beat;
  }
  uint32_t lastBeatN() const { return last_n_; }

 private:
  float h_[5], buf_[W], m1_, m2_, maxv_, spki_, npki_, thr_;
  uint32_t bi_, last_n_, chk_n_;
  bool have_;
};

// ---- Detector de pulso PPG (picos con umbral relativo a la envolvente) -----------
class PpgDetector {
 public:
  static constexpr uint32_t REFRACT = (FS_HZ * PPG_REFRACT_MS) / 1000;
  void init() { memset(this, 0, sizeof(*this)); }
  bool process(float x, uint32_t n, uint16_t& iv_ms) {
    iv_ms = 0;
    float ax = fabsf(x);
    env_ = ax > env_ ? ax : env_ * 0.9995f;
    bool beat = false;
    if (m1_ > m2_ && m1_ >= x) {
      float thr = fmaxf(PPG_MIN_AMP, 0.5f * env_);
      uint32_t pn = n - 1;
      if (m1_ > thr && (!have_ || pn - last_n_ >= REFRACT)) {
        if (have_) {
          uint32_t iv = (pn - last_n_) * 1000u / FS_HZ;
          if (iv >= RR_MIN_MS && iv <= RR_MAX_MS) iv_ms = (uint16_t)iv;
        }
        last_n_ = pn; have_ = true; beat = true;
      }
    }
    m2_ = m1_; m1_ = x;
    return beat;
  }
  uint32_t lastBeatN() const { return last_n_; }
 private:
  float env_, m1_, m2_; uint32_t last_n_; bool have_;
};

// ---- Resultado de una ventana de 1 s ------------------------------------------------
struct WindowOut {
  uint16_t hr_ecg_x10, hr_ppg_x10, rr_last_ms, rr_cv_x1000, emg_rms, flags;
  uint8_t quality, beats;
};

// ---- Procesador completo: ECG + EMG + PPG -> 1 registro por ventana -------------------
class BiosignalProcessor {
 public:
  void init() {
    qrs_.init(); ppg_.init(); rr_.clear(); pp_.clear();
    ecg_hp_.highpass(FS_HZ, ECG_HP_HZ); ecg_lp_.lowpass(FS_HZ, ECG_LP_HZ); ecg_nt_.notch(FS_HZ, MAINS_HZ);
    ppg_hp_.highpass(FS_HZ, PPG_HP_HZ); ppg_lp_.lowpass(FS_HZ, PPG_LP_HZ);
    emg_hp_.highpass(FS_HZ, EMG_HP_HZ); emg_nt_.notch(FS_HZ, MAINS_HZ);
    n_ = win_n_ = rail_ = beats_ = emg_cnt_ = 0; emg_acc_ = emg_max_ = 0;
    art_hold_ = hi_cnt_ = lo_cnt_ = irr_cnt_ = 0; gap_ = false;
  }
  void mark_gap() { gap_ = true; }

  // Procesa 1 muestra de cada canal. Devuelve true cuando 'out' contiene una ventana completa.
  bool push(uint16_t ecg_raw, uint16_t ppg_raw, uint16_t emg_raw, WindowOut& out) {
    n_++; win_n_++;
    if (ecg_raw <= ADC_RAIL_LO || ecg_raw >= ADC_RAIL_HI) rail_++;

    // ECG
    float e = ecg_nt_.process(ecg_lp_.process(ecg_hp_.process(ecg_seed_.apply(ecg_raw))));
    uint16_t iv;
    if (qrs_.process(e, n_, iv)) { beats_++; if (iv) rr_.push(iv); }

    // PPG
    float p = ppg_lp_.process(ppg_hp_.process(ppg_seed_.apply(ppg_raw)));
#if PPG_INVERT
    p = -p;
#endif
    if (ppg_.process(p, n_, iv) && iv) pp_.push(iv);

    // EMG: RMS por bloques de 100 ms (detector de movimiento, no EMG clínico)
    float m = emg_nt_.process(emg_hp_.process(emg_seed_.apply(emg_raw)));
    emg_acc_ += m * m;
    if (++emg_cnt_ >= (FS_HZ * EMG_BLOCK_MS) / 1000) {
      float rms = sqrtf(emg_acc_ / emg_cnt_);
      if (rms > emg_max_) emg_max_ = rms;
      emg_acc_ = 0; emg_cnt_ = 0;
    }

    if (win_n_ < (uint32_t)FS_HZ * ACQ_WINDOW_S) return false;
    finalize(out);
    return true;
  }

 private:
  void finalize(WindowOut& o) {
    const uint32_t stale = 5u * FS_HZ;
    if (n_ - qrs_.lastBeatN() > stale) rr_.clear();
    if (n_ - ppg_.lastBeatN() > stale) pp_.clear();

    uint16_t hr = rr_.n >= 3 ? (uint16_t)(600000UL / rr_.median(5)) : 0;   // bpm x10
    uint16_t hp = pp_.n >= 3 ? (uint16_t)(600000UL / pp_.median(5)) : 0;
    float cv = rr_.n >= 6 ? rr_.cv() : 0.f;

    uint16_t f = 0;
    bool warm = n_ < (uint32_t)WARMUP_S * FS_HZ;
    bool leadoff = rail_ > (win_n_ * 8) / 10;
    bool art_now = emg_max_ > EMG_ART_THRESH;
    bool art = art_now || art_hold_ > 0;
    if (art_now) art_hold_ = EMG_ART_HOLD_WIN; else if (art_hold_ > 0) art_hold_--;
    bool mismatch = hr && hp && fabsf((float)hr - (float)hp) > PPG_MISMATCH_FRAC * hr;

    if (warm) f |= FLAG_WARMUP;
    if (gap_) f |= FLAG_ADC_GAP;
    if (leadoff) f |= FLAG_LEAD_OFF;
    if (art) f |= FLAG_ARTIFACT_EMG;
    if (mismatch) f |= FLAG_PPG_MISMATCH;

    int q = 100;
    if (warm || leadoff) q = 0;
    else {
      if (art) q -= 50;
      if (!hr) q -= 40;
      if (mismatch) q -= 20;
      if (gap_) q -= 10;
      if (q < 0) q = 0;
    }

    // Alertas de tamizaje: solo con ventanas válidas y persistentes (anti falsos positivos)
    bool valid = !warm && !leadoff && !art && q >= 50;
    hi_cnt_  = (valid && hr >= HR_HIGH_BPM * 10) ? hi_cnt_ + 1 : 0;
    lo_cnt_  = (valid && hr > 0 && hr <= HR_LOW_BPM * 10) ? lo_cnt_ + 1 : 0;
    irr_cnt_ = (valid && rr_.n >= 6 && cv > IRR_CV_THR) ? irr_cnt_ + 1 : 0;
    if (hi_cnt_ >= ALERT_PERSIST_WIN) f |= FLAG_HR_HIGH;
    if (lo_cnt_ >= ALERT_PERSIST_WIN) f |= FLAG_HR_LOW;
    if (irr_cnt_ >= ALERT_PERSIST_WIN) f |= FLAG_IRREGULAR;

    o.hr_ecg_x10 = hr; o.hr_ppg_x10 = hp;
    o.rr_last_ms = rr_.last();
    float cv1000 = cv * 1000.f; o.rr_cv_x1000 = cv1000 > 1000.f ? 1000 : (uint16_t)cv1000;
    o.emg_rms = emg_max_ > 65535.f ? 65535 : (uint16_t)emg_max_;
    o.flags = f; o.quality = (uint8_t)q; o.beats = (uint8_t)(beats_ > 255 ? 255 : beats_);

    win_n_ = 0; rail_ = 0; beats_ = 0; emg_max_ = 0; gap_ = false;
  }

  Biquad ecg_hp_, ecg_lp_, ecg_nt_, ppg_hp_, ppg_lp_, emg_hp_, emg_nt_;
  DcSeed ecg_seed_, ppg_seed_, emg_seed_;
  QrsDetector qrs_; PpgDetector ppg_;
  IntervalBuf rr_, pp_;
  uint32_t n_, win_n_, rail_, beats_, emg_cnt_;
  float emg_acc_, emg_max_;
  uint8_t art_hold_, hi_cnt_, lo_cnt_, irr_cnt_;
  bool gap_;
};
