"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useI18n } from "@/i18n";
import { api } from "@/lib/api";
import { useAlertSound } from "@/lib/alert-sound";
import { MonitorSocket } from "@/lib/monitor-ws";

/** Campana global del promotor: cuenta alertas por atender de TODO su alcance (no solo del participante en pantalla) y avisa con sonido opcional. */
export function AlertBell() {
  const { t } = useI18n();
  const [n, setN] = useState(0);
  const snd = useAlertSound();
  const notify = useRef(snd.notify);
  useEffect(() => { notify.current = snd.notify; }, [snd.notify]);

  const refresh = useCallback(() => { api<{ pending: number }>("/alerts/count").then((r) => setN(r.pending)).catch(() => { /* sin red */ }); }, []);
  useEffect(() => {
    refresh();
    const sock = new MonitorSocket({ onState: () => {}, onSubscribed: refresh, onEvent: (e) => { if (e.type === "alert") { refresh(); if (e.ev === 1) notify.current(); } } }, "alerts");
    sock.start();
    const iv = window.setInterval(refresh, 60_000);                 // red de seguridad (p. ej. alertas confirmadas desde otra tableta)
    const onFocus = () => refresh();
    window.addEventListener("focus", onFocus);
    return () => { sock.stop(); window.clearInterval(iv); window.removeEventListener("focus", onFocus); };
  }, [refresh]);

  const label = snd.enabled ? (snd.unlocked ? t("alerts.soundOn") : t("alerts.soundLocked")) : t("alerts.soundOff");
  return (
    <>
      <Link href="/alerts" className={`bell ${n > 0 ? "bell--on" : ""}`} aria-label={t("alerts.pendingBadge", { n })}>
        <span aria-hidden="true">🔔</span> <strong>{n > 99 ? "99+" : n}</strong>
      </Link>
      <button type="button" className="btn btn--ghost" aria-pressed={snd.enabled} onClick={() => void snd.toggle()} title={label}>
        <span aria-hidden="true">{snd.enabled ? (snd.unlocked ? "🔊" : "🔈") : "🔇"}</span><span className="sr-only">{label}</span>
      </button>
    </>
  );
}
