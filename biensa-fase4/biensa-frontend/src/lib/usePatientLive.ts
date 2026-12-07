"use client";
import { useEffect, useRef, useState } from "react";
import { api } from "./api";
import { MonitorSocket, type LinkState, type WsEvent } from "./monitor-ws";
import { P_WINDOW_S, mergeP, toPPoint, type PPoint, type PRaw } from "./patient-series";

export type DayRow = { day: string; minutes: number; hr_avg: number | null; notice: boolean };
type DeviceInfo = { assigned: boolean; st?: "online" | "offline" | null };
// El servidor REDACTA los eventos del paciente (ver app/redact.py): llegan con menos campos que los del promotor.
type PatientEvent = { type: "measurement" } & PRaw | { type: "alert"; ts: string } | { type: "device_status"; st: "online" | "offline" };

export const FRESH_MS = 5_000;

/** Estado en vivo del PROPIO paciente: serie de 5 min, equipo, aviso neutro e historial por día. */
export function usePatientLive(code: string | null) {
  const [points, setPoints] = useState<PPoint[]>([]);
  const [device, setDevice] = useState<DeviceInfo | null>(null);
  const [notice, setNotice] = useState(false);
  const [days, setDays] = useState<DayRow[] | null>(null);
  const [link, setLink] = useState<LinkState>("connecting");
  const [lastRxAt, setLastRxAt] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const ref = useRef<PPoint[]>([]);

  useEffect(() => { const id = window.setInterval(() => setNow(Date.now()), 1_000); return () => window.clearInterval(id); }, []);

  useEffect(() => {
    ref.current = []; setPoints([]); setDevice(null); setNotice(false); setDays(null); setLastRxAt(null);
    if (!code) return;
    let alive = true;
    const merge = (inc: PPoint[]) => { ref.current = mergeP(ref.current, inc); setPoints(ref.current); };

    const loadHistory = () => api<{ days: DayRow[] }>(`/subjects/${code}/history?days=14`).then((r) => alive && setDays(r.days)).catch(() => { /* se reintenta */ });
    const backfill = async () => {
      const from = new Date(Date.now() - (P_WINDOW_S + 60) * 1000).toISOString();
      const to = new Date(Date.now() + 10 * 60_000).toISOString();
      try {
        const r = await api<{ items: PRaw[] }>(`/subjects/${code}/measurements?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}&limit=900`);
        if (alive) merge(r.items.map(toPPoint).filter((p): p is PPoint => p !== null));
      } catch { /* idem */ }
      try { const d = await api<DeviceInfo>(`/subjects/${code}/device`); if (alive) setDevice(d); } catch { /* idem */ }
      try { const a = await api<unknown[]>(`/subjects/${code}/alerts`); if (alive) setNotice(a.length > 0); } catch { /* idem */ }
      void loadHistory();
    };

    const onEvent = (raw: WsEvent) => {
      const e = raw as unknown as PatientEvent;                 // el tipo WsEvent describe al promotor; el paciente recibe la versión redactada
      if (e.type === "measurement") { const p = toPPoint(e); if (p) { merge([p]); setLastRxAt(Date.now()); } }
      else if (e.type === "alert") setNotice(true);              // aviso neutro: sin tipo ni cifras
      else setDevice((d) => ({ assigned: d?.assigned ?? true, st: e.st }));
    };
    const sock = new MonitorSocket({ onState: (s) => alive && setLink(s), onEvent, onSubscribed: () => void backfill() });
    sock.start(code);
    const onFocus = () => void loadHistory();
    window.addEventListener("focus", onFocus);
    return () => { alive = false; sock.stop(); window.removeEventListener("focus", onFocus); };
  }, [code]);

  const fresh = lastRxAt !== null && now - lastRxAt <= FRESH_MS;
  return { points, device, notice, days, link, fresh, lastRxAt };
}
