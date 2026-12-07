// Cliente WebSocket del monitor: autenticación por primer mensaje, reconexión con backoff, vigilancia de enlace y renovación de token.
import { getAccessToken, getExpiry, refreshSession } from "./session";
import type { RawMeasurement } from "./series";

export type LinkState = "connecting" | "live" | "reconnecting" | "closed";
export type DeviceLive = { st: "online" | "offline"; rssi: number | null; backlog: number | null };
export type LiveAlert = { id: number; ts: string; flags: string[]; hr_bpm: number | null; ev: number };
export type WsEvent =
  | ({ type: "measurement"; subject: string; device: string } & RawMeasurement)
  | { type: "alert"; id: number; subject: string; device: string; ev: number; flags: string[]; hr_bpm: number | null; ts: string }
  | { type: "device_status"; subject: string | null; device: string; st: "online" | "offline"; rssi: number | null; backlog: number | null };

type Handlers = { onState: (s: LinkState) => void; onEvent: (e: WsEvent) => void; onSubscribed: () => void };
const PATH = process.env.NEXT_PUBLIC_WS_PATH ?? "/ws";
const EVENT_TYPES = new Set(["measurement", "alert", "device_status"]);

export class MonitorSocket {
  private ws: WebSocket | null = null;
  private subject: string | null = null;
  private attempt = 0;
  private stopped = true;
  private ready = false;
  private lastRx = 0;
  private retry: number | undefined;
  private ping: number | undefined;
  private watchdog: number | undefined;

  /** mode "subject": flujo completo de UN participante. mode "alerts": solo alertas de todos los participantes del alcance. */
  constructor(private h: Handlers, private mode: "subject" | "alerts" = "subject") {}

  start(subject?: string) {
    this.subject = subject ?? null; this.stopped = false; this.attempt = 0;
    window.addEventListener("online", this.onOnline); window.addEventListener("offline", this.onOffline);
    void this.open();
  }

  stop() {
    this.stopped = true;
    window.removeEventListener("online", this.onOnline); window.removeEventListener("offline", this.onOffline);
    this.clearTimers(); window.clearTimeout(this.retry);
    const ws = this.ws; this.ws = null;
    if (ws) { ws.onclose = null; ws.onmessage = null; ws.close(1000); }
  }

  private onOnline = () => { if (!this.stopped && this.ws?.readyState !== WebSocket.OPEN) { window.clearTimeout(this.retry); this.attempt = 0; void this.open(); } };
  private onOffline = () => { if (!this.stopped) this.h.onState("reconnecting"); };

  private clearTimers() { window.clearInterval(this.ping); window.clearInterval(this.watchdog); }

  private schedule(immediate = false) {
    if (this.stopped) return;
    this.h.onState("reconnecting");
    const base = Math.min(30_000, 1_000 * 2 ** Math.min(this.attempt, 5));
    window.clearTimeout(this.retry);
    this.retry = window.setTimeout(() => void this.open(), immediate ? 0 : base * (0.7 + Math.random() * 0.6));
  }

  private async open() {
    if (this.stopped) return;
    this.h.onState(this.attempt === 0 ? "connecting" : "reconnecting");
    const exp = getExpiry();
    if (!getAccessToken() || !exp || exp - Date.now() < 30_000) {
      try { await refreshSession({ stale: getAccessToken() ?? undefined }); } catch { this.attempt++; this.schedule(); return; }   // sin red
    }
    const token = getAccessToken();
    if (!token) { this.h.onState("closed"); return; }                     // la sesión terminó: AuthProvider redirige al login
    if (this.stopped) return;

    const ws = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}${PATH}`);
    this.ws = ws; this.ready = false;
    ws.onopen = () => {
      ws.send(JSON.stringify({ type: "auth", token }));                   // el JWT NO viaja en la URL
      this.lastRx = Date.now();
      this.ping = window.setInterval(() => { if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: "ping" })); }, 15_000);
      this.watchdog = window.setInterval(() => { if (Date.now() - this.lastRx > 40_000) ws.close(); }, 5_000);   // enlace “zombi”
    };
    ws.onmessage = (m: MessageEvent<string>) => {
      let d: { type?: string; subject?: string };
      try { d = JSON.parse(m.data); } catch { return; }
      this.lastRx = Date.now();
      if (d.type === "ready") {
        this.ready = true;
        if (this.mode === "alerts") ws.send(JSON.stringify({ type: "subscribe_alerts" }));
        else if (this.subject) ws.send(JSON.stringify({ type: "subscribe", subject: this.subject }));
      }
      else if (d.type === "subscribed_alerts") { this.attempt = 0; this.h.onState("live"); this.h.onSubscribed(); }
      else if (d.type === "subscribed") { if (d.subject === this.subject) { this.attempt = 0; this.h.onState("live"); this.h.onSubscribed(); } }
      else if (d.type === "error") { this.stopped = true; this.h.onState("closed"); ws.close(1000); }   // sujeto fuera de alcance: no reintentar
      else if (d.type && EVENT_TYPES.has(d.type) && (this.mode === "alerts" ? d.type === "alert" : (d as { subject?: string }).subject === this.subject)) this.h.onEvent(d as WsEvent);
    };
    ws.onclose = (ev: CloseEvent) => {
      this.clearTimers();
      if (this.ws === ws) this.ws = null;
      if (this.stopped) return;
      if (ev.code === 4403) { this.h.onState("closed"); return; }         // contraseña temporal pendiente
      this.attempt++;
      this.schedule(ev.code === 4401 && this.attempt === 1);             // 4401: token vencido; open() lo renueva antes de reconectar
    };
  }
}
