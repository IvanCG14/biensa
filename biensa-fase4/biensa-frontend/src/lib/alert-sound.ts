"use client";
import { useCallback, useEffect, useState } from "react";

// Sonido/vibración opcional ante alertas en vivo. El navegador exige un gesto del usuario para habilitar el audio:
// el botón lo desbloquea; tras recargar la página, el primer toque en cualquier parte lo vuelve a desbloquear.
const KEY = "biensa_alert_sound";               // solo una preferencia (sin datos clínicos)
let ctx: AudioContext | null = null;

const pref = () => { try { return localStorage.getItem(KEY) === "1"; } catch { return false; } };
const setPref = (on: boolean) => { try { localStorage.setItem(KEY, on ? "1" : "0"); } catch { /* sin storage */ } };
const isUnlocked = () => ctx?.state === "running";

async function unlock(): Promise<boolean> {
  try {
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return false;
    ctx ??= new AC();
    await ctx.resume();
    return ctx.state === "running";
  } catch { return false; }
}

export function beep() {
  if (isUnlocked() && ctx) {
    const c = ctx;
    [0, 0.28, 0.56].forEach((d) => {
      const o = c.createOscillator(), g = c.createGain();
      o.type = "square"; o.frequency.value = 880; g.gain.value = 0.12;
      o.connect(g).connect(c.destination);
      o.start(c.currentTime + d); o.stop(c.currentTime + d + 0.18);
    });
  }
  try { navigator.vibrate?.([200, 100, 200]); } catch { /* iOS no soporta vibración */ }
}

export function useAlertSound() {
  const [enabled, setEnabled] = useState(false);
  const [unlocked, setUnlocked] = useState(false);
  useEffect(() => { setEnabled(pref()); setUnlocked(isUnlocked()); }, []);
  useEffect(() => {
    if (!enabled || unlocked) return;
    const h = async () => { if (await unlock()) setUnlocked(true); };
    window.addEventListener("pointerdown", h, { once: true });
    return () => window.removeEventListener("pointerdown", h);
  }, [enabled, unlocked]);
  const toggle = useCallback(async () => {
    if (enabled) { setPref(false); setEnabled(false); return; }
    const ok = await unlock();
    setPref(true); setEnabled(true); setUnlocked(ok);
    if (ok) beep();                                // confirma que suena
  }, [enabled]);
  const notify = useCallback(() => { if (pref()) beep(); }, []);
  return { enabled, unlocked, toggle, notify };
}
