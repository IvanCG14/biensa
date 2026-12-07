"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "./api";
import { MonitorSocket, type DeviceLive, type LinkState, type LiveAlert, type WsEvent } from "./monitor-ws";
import { WINDOW_S, mergePoints, toPoint, type Point, type RawMeasurement } from "./series";

type RestAlert = { id: number; ts: string; ev: number; types: string[]; hr_bpm: number | null; acknowledged: boolean };

/** Estado en vivo de UN participante: serie de 5 min (relleno de hueco + WS), enlace, estado del equipo y alertas por atender. */
export function useMonitor(subject: string | null) {
  const [points, setPoints] = useState<Point[]>([]);
  const [link, setLink] = useState<LinkState>("connecting");
  const [device, setDevice] = useState<DeviceLive | null>(null);
  const [alerts, setAlerts] = useState<LiveAlert[]>([]);
  const [lastRxAt, setLastRxAt] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const ref = useRef<Point[]>([]);

  useEffect(() => { const id = window.setInterval(() => setNow(Date.now()), 1_000); return () => window.clearInterval(id); }, []);

  useEffect(() => {
    ref.current = []; setPoints([]); setAlerts([]); setDevice(null); setLastRxAt(null);
    if (!subject) return;
    let alive = true;
    const merge = (inc: Point[]) => { ref.current = mergePoints(ref.current, inc); setPoints(ref.current); };
    const addAlert = (a: LiveAlert) => setAlerts((cur) => [a, ...cur.filter((x) => x.id !== a.id)].slice(0, 10));

    // Relleno de hueco (primer arranque y cada reconexión): idempotente gracias a la deduplicación por (b,s)
    const backfill = async () => {
      const from = new Date(Date.now() - (WINDOW_S + 60) * 1000).toISOString();
      const to = new Date(Date.now() + 10 * 60_000).toISOString();            // tolera relojes de equipo adelantados
      try {
        const r = await api<{ items: RawMeasurement[] }>(`/subjects/${subject}/measurements?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}&limit=900`);
        if (alive) merge(r.items.map(toPoint).filter((p): p is Point => p !== null));
      } catch { /* se reintenta en la próxima reconexión */ }
      try {
        const rows = await api<RestAlert[]>(`/subjects/${subject}/alerts?limit=20&include_historical=false`);
        if (alive) rows.filter((a) => !a.acknowledged).forEach((a) => addAlert({ id: a.id, ts: a.ts, flags: a.types, hr_bpm: a.hr_bpm, ev: a.ev }));
      } catch { /* idem */ }
    };

    const onEvent = (e: WsEvent) => {
      if (e.type === "measurement") { const p = toPoint(e); if (p) { merge([p]); setLastRxAt(Date.now()); } }
      else if (e.type === "alert") addAlert({ id: e.id, ts: e.ts, flags: e.flags, hr_bpm: e.hr_bpm, ev: e.ev });
      else setDevice({ st: e.st, rssi: e.rssi, backlog: e.backlog });
    };
    const sock = new MonitorSocket({ onState: (s) => alive && setLink(s), onEvent, onSubscribed: () => void backfill() });
    sock.start(subject);
    return () => { alive = false; sock.stop(); };
  }, [subject]);

  const dismissAlert = useCallback((id: number) => setAlerts((cur) => cur.filter((a) => a.id !== id)), []);
  return { points, link, device, alerts, lastRxAt, now, dismissAlert };
}
