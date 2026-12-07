// Estado de sesión en el NAVEGADOR. El access token vive solo en memoria de la pestaña (nunca en storage).
// Entre pestañas: navigator.locks serializa las renovaciones y BroadcastChannel comparte el access token nuevo,
// de modo que dos pestañas jamás presentan el mismo refresh token a la vez (la rotación del backend lo trataría como robo).
import type { Locale } from "@/i18n";

export type Role = "promotor" | "paciente";
export type Session = { access_token: string; expires_in: number; role: Role; locale: Locale; subject_code: string | null; must_change_password: boolean; can_erase: boolean };
export type SessionEvent = { type: "session"; session: Session } | { type: "logout"; reason?: string };
type Listener = (e: SessionEvent) => void;

const PENDING_LOGOUT = "biensa_pending_logout";    // sessionStorage: cierre de sesión que no pudo llegar al servidor (sin red)
let current: { session: Session; exp: number } | null = null;   // exp en ms
const listeners = new Set<Listener>();
let bc: BroadcastChannel | null = null;

function emit(e: SessionEvent) { listeners.forEach((l) => l(e)); }

function channel(): BroadcastChannel | null {
  if (bc || typeof BroadcastChannel === "undefined") return bc;
  bc = new BroadcastChannel("biensa-auth");
  bc.onmessage = (m: MessageEvent<SessionEvent>) => {
    if (m.data.type === "session") { current = { session: m.data.session, exp: Date.now() + m.data.session.expires_in * 1000 }; emit(m.data); }
    else if (m.data.type === "logout") { current = null; emit(m.data); }
  };
  return bc;
}

export function subscribe(l: Listener): () => void { channel(); listeners.add(l); return () => { listeners.delete(l); }; }
export function getSession(): Session | null { return current?.session ?? null; }
export function getAccessToken(): string | null { return current?.session.access_token ?? null; }
export function getExpiry(): number | null { return current?.exp ?? null; }

/** Adopta una sesión (login, refresh o PATCH /auth/me) y la comparte con las demás pestañas. */
export function adoptSession(session: Session) {
  current = { session, exp: Date.now() + session.expires_in * 1000 };
  channel()?.postMessage({ type: "session", session } satisfies SessionEvent);
  emit({ type: "session", session });
}

export function clearSession(reason?: string, broadcast = true) {
  current = null;
  if (broadcast) channel()?.postMessage({ type: "logout", reason } satisfies SessionEvent);
  emit({ type: "logout", reason });
}

/**
 * Renueva el access token vía BFF. `stale` = el token que la persona que llama ya sabe caducado/rechazado: si otra pestaña
 * (o una solicitud anterior de esta) ya lo reemplazó, se reutiliza el nuevo sin tocar la red.
 * Devuelve null si la sesión terminó (401); lanza si no hay conectividad (la sesión sigue siendo válida).
 */
export async function refreshSession(opts: { stale?: string } = {}): Promise<Session | null> {
  channel();
  const run = async (): Promise<Session | null> => {
    const c = current;
    if (c && opts.stale !== undefined && c.session.access_token !== opts.stale && c.exp - Date.now() > 5_000) return c.session;
    const r = await fetch("/api/session/refresh", { method: "POST", credentials: "same-origin", cache: "no-store" });
    if (r.status === 401) { current = null; return null; }
    if (!r.ok) throw new Error(`refresh ${r.status}`);
    const s = (await r.json()) as Session;
    adoptSession(s);
    return s;
  };
  return typeof navigator !== "undefined" && navigator.locks ? navigator.locks.request("biensa-refresh", run) : run();
}

/** Cierre de sesión en servidor; si no hay red queda pendiente (la cookie httpOnly solo la puede borrar el servidor). */
export async function serverLogout(): Promise<boolean> {
  try {
    const r = await fetch("/api/session/logout", { method: "POST", credentials: "same-origin", cache: "no-store" });
    if (!r.ok) throw new Error(String(r.status));
    sessionStorage.removeItem(PENDING_LOGOUT);
    return true;
  } catch {
    try { sessionStorage.setItem(PENDING_LOGOUT, "1"); } catch { /* modo privado */ }
    return false;
  }
}
export const hasPendingLogout = () => { try { return sessionStorage.getItem(PENDING_LOGOUT) === "1"; } catch { return false; } };
