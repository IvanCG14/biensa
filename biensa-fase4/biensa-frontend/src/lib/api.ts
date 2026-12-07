import { getAccessToken, refreshSession } from "./session";

const BASE = process.env.NEXT_PUBLIC_API_BASE ?? "/api/v1";

export class ApiError extends Error {
  /** `code`: código de negocio cuando el backend responde {detail:{code}} (p. ej. confirm_mismatch, wrong_password). */
  constructor(public status: number, public detail?: string, public code?: string) { super(detail ?? code ?? `HTTP ${status}`); }
}

/** fetch autenticado: Bearer en memoria; ante 401 renueva UNA vez (coordinado entre pestañas) y reintenta. */
export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const call = (token: string | null) => fetch(BASE + path, {
    ...init, cache: "no-store",
    headers: { ...(init.headers as Record<string, string> | undefined), ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(init.body ? { "Content-Type": "application/json" } : {}) },
  });
  const used = getAccessToken();
  let r = await call(used);
  if (r.status === 401) {
    const s = await refreshSession({ stale: used ?? undefined });
    if (!s) throw new ApiError(401, "session_expired");
    r = await call(s.access_token);
  }
  if (!r.ok) {
    const j = (await r.json().catch(() => null)) as { detail?: unknown } | null;
    const d = j?.detail;
    throw new ApiError(r.status, typeof d === "string" ? d : undefined, d && typeof d === "object" ? (d as { code?: string }).code : undefined);
  }
  return r.status === 204 ? (undefined as T) : ((await r.json()) as T);
}
