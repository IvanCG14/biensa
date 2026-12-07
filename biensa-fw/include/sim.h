#pragma once
// ============================================================================
//  Biensa - Fase 1 - Generador de señales sintéticas (ECG/PPG/EMG)
//  Permite probar TODO el pipeline en un ESP32 desnudo (sin AFE) y en el PC.
// ============================================================================
#include <stdint.h>
#include <math.h>
#include "config.h"

struct SimSignals {
  float hr_bpm = 72.f;
  float irregular = 0.f;      // 0 = regular; 0.5 = RR variable ±50 %
  bool emg_burst = false;     // ráfaga de movimiento
  bool leadoff = false;       // ECG saturado en el riel

  void next(uint16_t& ecg, uint16_t& ppg, uint16_t& emg) {
    if (period_n_ == 0 || phase_n_ >= period_n_) {
      phase_n_ = 0;
      float base = FS_HZ * 60.0f / hr_bpm;
      float p = base * (1.0f + irregular * noise());
      if (p < 0.3f * FS_HZ) p = 0.3f * FS_HZ;
      period_n_ = (uint32_t)p;
    }
    float t = phase_n_ / (float)FS_HZ;
    float u = phase_n_ / (float)period_n_;
    auto g = [&](float mu, float sg) { float z = (t - mu) / sg; return expf(-z * z); };

    wander_ += 2 * kPi_ * 0.25f / FS_HZ; if (wander_ > 2 * kPi_) wander_ -= 2 * kPi_;
    mains_  += 2 * kPi_ * 60.0f / FS_HZ; if (mains_  > 2 * kPi_) mains_  -= 2 * kPi_;

    float e = 2048.f + 60.f * g(0.05f, 0.02f)          // onda P
            - 120.f * g(0.135f, 0.010f)                // Q
            + 900.f * g(0.150f, 0.012f)                // R
            - 150.f * g(0.168f, 0.010f)                // S
            + 220.f * g(0.300f, 0.040f)                // T
            + 150.f * sinf(wander_)                    // deriva de línea base
            + 40.f * sinf(mains_)                      // interferencia de red 60 Hz
            + 8.f * noise();
    float pp = 2048.f + 350.f * sinf(2 * kPi_ * u) + 90.f * sinf(4 * kPi_ * u + 1.f) + 5.f * noise();
    float em = 2048.f + 10.f * noise() + (emg_burst ? 350.f * noise() : 0.f);

    ecg = leadoff ? 4095 : clamp(e);
    ppg = clamp(pp);
    emg = clamp(em);
    phase_n_++;
  }

 private:
  static constexpr float kPi_ = 3.14159265358979f;
  uint32_t rng_ = 12345u, phase_n_ = 0, period_n_ = 0;
  float wander_ = 0, mains_ = 0;
  float noise() { rng_ = rng_ * 1664525u + 1013904223u; return ((rng_ >> 8) & 0xFFFFu) / 32768.0f - 1.0f; }
  static uint16_t clamp(float v) { return v < 0 ? 0 : (v > 4095 ? 4095 : (uint16_t)v); }
};
