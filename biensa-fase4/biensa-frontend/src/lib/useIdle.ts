"use client";
import { useEffect, useRef, useState } from "react";

const KEY = "biensa_last_activity";     // solo una marca de tiempo (sin datos clínicos): comparte la actividad entre pestañas
const EVENTS = ["pointerdown", "keydown", "touchstart", "wheel"] as const;

/**
 * Cierra la sesión tras `ms` sin interacción en NINGUNA pestaña (tablets compartidas en brigadas).
 * Devuelve los segundos restantes durante los últimos `warnMs` (aviso suave) y null fuera de esa ventana.
 */
export function useIdleLogout(active: boolean, ms: number, warnMs: number, onIdle: () => void): number | null {
  const cb = useRef(onIdle);
  const [left, setLeft] = useState<number | null>(null);
  useEffect(() => { cb.current = onIdle; }, [onIdle]);
  useEffect(() => {
    if (!active) { setLeft(null); return; }
    let last = 0;
    const touch = () => {
      const now = Date.now();
      if (now - last < 1_000) return;                 // limita escrituras a 1 Hz
      last = now;
      try { localStorage.setItem(KEY, String(now)); } catch { /* sin storage */ }
    };
    touch();
    EVENTS.forEach((e) => window.addEventListener(e, touch, { passive: true }));
    const iv = window.setInterval(() => {
      let t = last;
      try { t = Math.max(t, Number(localStorage.getItem(KEY)) || 0); } catch { /* */ }
      const idle = Date.now() - t;
      if (idle > ms) { setLeft(null); cb.current(); }
      else setLeft(idle > ms - warnMs ? Math.max(Math.ceil((ms - idle) / 1000), 1) : null);
    }, 1_000);
    return () => { EVENTS.forEach((e) => window.removeEventListener(e, touch)); window.clearInterval(iv); setLeft(null); };
  }, [active, ms, warnMs]);
  return left;
}
