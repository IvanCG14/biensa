"use client";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { usePathname, useRouter } from "next/navigation";
import { useI18n, type Locale } from "@/i18n";
import { api } from "./api";
import { adoptSession, clearSession, getAccessToken, getExpiry, getSession, hasPendingLogout, refreshSession, serverLogout, subscribe, type Role, type Session } from "./session";
import { useIdleLogout } from "./useIdle";

export const IDLE_MS = 10 * 60_000;           // cierre estricto (LOPDP, tabletas compartidas)
export const IDLE_WARN_MS = 60_000;           // aviso suave en el último minuto (a los 9 min)
export const HOME = { promotor: "/monitor", paciente: "/mi-panel" } as const;

type Status = "loading" | "authed" | "anon" | "error";
export type User = { role: Role; locale: Locale; subjectCode: string | null; mustChange: boolean; canErase: boolean };
export type LoginResult = { ok: true } | { ok: false; code: "invalid" | "locked" | "unreachable" | "error" };
type Ctx = {
  status: Status; user: User | null; error: "offline" | null; idleLeft: number | null;
  login: (username: string, password: string) => Promise<LoginResult>;
  logout: (reason?: "idle" | "expired") => Promise<void>;
  changeLocale: (l: Locale) => Promise<void>;
  retry: () => void;
};
const AuthCtx = createContext<Ctx | null>(null);
const toUser = (s: Session): User => ({ role: s.role, locale: s.locale, subjectCode: s.subject_code, mustChange: !!s.must_change_password, canErase: !!s.can_erase });

export function AuthProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname() ?? "";
  const { setLocale } = useI18n();
  const [status, setStatus] = useState<Status>("loading");
  const [user, setUser] = useState<User | null>(null);
  const [error, setError] = useState<"offline" | null>(null);
  const [tick, setTick] = useState(0);                 // fuerza re-planificar la renovación (visibilidad, red recuperada, reintento)
  const [attempt, setAttempt] = useState(0);
  const startPath = useRef(pathname);

  // 1) Eventos de sesión (propios y de otras pestañas) -> estado de React
  useEffect(() => subscribe((e) => {
    if (e.type === "session") { setUser(toUser(e.session)); setLocale(e.session.locale); setStatus("authed"); setError(null); }
    else {
      setUser(null); setStatus("anon");
      router.replace(e.reason ? `/login?reason=${e.reason}` : "/login");
    }
  }), [router, setLocale]);

  // 2) Arranque: el access token está solo en memoria, así que al cargar se recupera con la cookie de refresh
  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (startPath.current === "/login") { setStatus("anon"); return; }
      try {
        if (hasPendingLogout() && !(await serverLogout())) { setError("offline"); setStatus("error"); return; }
        const s = await refreshSession();
        if (cancelled) return;
        if (!s) { setStatus("anon"); router.replace("/login"); }       // el servidor ya borró las cookies (sin bucle con el middleware)
      } catch { if (!cancelled) { setError("offline"); setStatus("error"); } }
    })();
    return () => { cancelled = true; };
  }, [attempt, router]);

  // 3) Renovación silenciosa 60 s antes de expirar (con jitter para no coincidir con otras pestañas)
  useEffect(() => {
    if (status !== "authed") return;
    const exp = getExpiry(); if (!exp) return;
    const delay = Math.max(exp - Date.now() - 60_000 - Math.random() * 5_000, 0);
    const id = window.setTimeout(async () => {
      try {
        const s = await refreshSession({ stale: getAccessToken() ?? undefined });
        if (!s) clearSession("expired");
      } catch { window.setTimeout(() => setTick((n) => n + 1), 15_000); }   // sin red: reintentar; la sesión sigue siendo válida
    }, delay);
    return () => window.clearTimeout(id);
  }, [status, user, tick]);

  // 4) Al volver a la pestaña o recuperar la red, re-evaluar (los timers se pausan con la tableta suspendida)
  useEffect(() => {
    const bump = () => { if (document.visibilityState === "visible") setTick((n) => n + 1); };
    const online = async () => { if (hasPendingLogout()) await serverLogout(); setTick((n) => n + 1); };
    document.addEventListener("visibilitychange", bump); window.addEventListener("online", online);
    return () => { document.removeEventListener("visibilitychange", bump); window.removeEventListener("online", online); };
  }, []);

  const logout = useCallback(async (reason?: "idle" | "expired") => {
    await serverLogout();                             // PRIMERO borra la cookie httpOnly (si no, el middleware rebotaría /login -> inicio); sin red queda pendiente
    clearSession(reason, true);                       // memoria + otras pestañas + navegación (vía evento)
  }, []);
  const idleLeft = useIdleLogout(status === "authed", IDLE_MS, IDLE_WARN_MS, () => { void logout("idle"); });

  const login = useCallback<Ctx["login"]>(async (username, password) => {
    let r: Response;
    try {
      r = await fetch("/api/session/login", { method: "POST", credentials: "same-origin", cache: "no-store",
        headers: { "Content-Type": "application/json" }, body: JSON.stringify({ username, password }) });
    } catch { return { ok: false, code: "unreachable" }; }
    if (!r.ok) return { ok: false, code: r.status === 401 ? "invalid" : r.status === 429 ? "locked" : r.status === 502 ? "unreachable" : "error" };
    const s = (await r.json()) as Session;
    adoptSession(s);
    router.replace(s.must_change_password ? "/change-password" : HOME[s.role]);
    return { ok: true };
  }, [router]);

  const changeLocale = useCallback(async (l: Locale) => {
    setLocale(l);                                     // inmediato; se persiste en el servidor si hay sesión
    const cur = getSession();
    if (!cur) return;
    try {
      const r = await api<{ access_token: string; expires_in: number; locale: Locale }>("/auth/me", { method: "PATCH", body: JSON.stringify({ locale: l }) });
      adoptSession({ ...cur, access_token: r.access_token, expires_in: r.expires_in, locale: r.locale });
    } catch { /* sin red: queda la elección local; el servidor conserva la anterior */ }
  }, [setLocale]);

  const value = useMemo<Ctx>(() => ({ status, user, error, idleLeft, login, logout, changeLocale, retry: () => { setError(null); setStatus("loading"); setAttempt((n) => n + 1); } }),
    [status, user, error, idleLeft, login, logout, changeLocale]);
  return <AuthCtx.Provider value={value}>{children}</AuthCtx.Provider>;
}

export function useAuth(): Ctx {
  const c = useContext(AuthCtx);
  if (!c) throw new Error("useAuth fuera de AuthProvider");
  return c;
}
