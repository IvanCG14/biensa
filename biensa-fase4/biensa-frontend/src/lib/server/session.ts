// Utilidades SOLO de servidor para el BFF de sesión. Sin dependencias en runtime (los tipos de next se borran al compilar).
import type { NextRequest, NextResponse } from "next/server";

export const RT_COOKIE = "biensa_rt";       // refresh token: httpOnly, Path=/api/session (el JS del navegador nunca lo ve)
export const MARK_COOKIE = "biensa_s";      // marcador de sesión (rol): httpOnly, solo para redirecciones del middleware; NO autoriza nada
export const BACKEND = process.env.BACKEND_INTERNAL_URL ?? "http://127.0.0.1:8000";
const SECURE = process.env.COOKIE_SECURE === "true";

/** Defensa CSRF adicional a SameSite=Strict: el Origin debe coincidir con el Host al que llegó la petición. */
export function sameOrigin(origin: string | null, host: string | null): boolean {
  if (!origin || !host) return false;
  try { return new URL(origin).host === host; } catch { return false; }
}

/** Lee `exp` (segundos) del payload de un JWT SIN verificarlo (solo para calcular Max-Age de la cookie). */
export function jwtExp(token: string): number | null {
  try {
    const part = token.split(".")[1];
    const json = Buffer.from(part.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8");
    const exp = JSON.parse(json).exp;
    return typeof exp === "number" ? exp : null;
  } catch { return null; }
}

export function cookieMaxAge(refresh: string, nowSec = Math.floor(Date.now() / 1000)): number {
  const exp = jwtExp(refresh);
  return exp ? Math.max(exp - nowSec, 0) : 7 * 86400;
}

const base = { httpOnly: true, secure: SECURE, sameSite: "strict" as const };

export function setSession(res: NextResponse, refresh: string, role: string) {
  const maxAge = cookieMaxAge(refresh);
  res.cookies.set(RT_COOKIE, refresh, { ...base, path: "/api/session", maxAge });
  res.cookies.set(MARK_COOKIE, role, { ...base, path: "/", maxAge });
}

export function clearSession(res: NextResponse) {
  res.cookies.set(RT_COOKIE, "", { ...base, path: "/api/session", maxAge: 0 });
  res.cookies.set(MARK_COOKIE, "", { ...base, path: "/", maxAge: 0 });
}

/** Llama al backend por la red interna. Devuelve null si no hay conectividad (=> 502 en el BFF, sin tocar cookies). */
export async function callBackend(path: string, body: unknown, req: NextRequest, extra: Record<string, string> = {}): Promise<Response | null> {
  try {
    return await fetch(BACKEND + path, {
      method: "POST", cache: "no-store", signal: AbortSignal.timeout(10_000),
      headers: { "content-type": "application/json", "x-forwarded-for": req.headers.get("x-forwarded-for") ?? "", ...extra },
      body: JSON.stringify(body),
    });
  } catch { return null; }
}
