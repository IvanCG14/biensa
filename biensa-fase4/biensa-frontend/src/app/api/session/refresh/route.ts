import { NextRequest, NextResponse } from "next/server";
import { RT_COOKIE, callBackend, clearSession, sameOrigin, setSession } from "@/lib/server/session";

export const dynamic = "force-dynamic";
const NO_STORE = { "Cache-Control": "no-store" };

export async function POST(req: NextRequest) {
  if (!sameOrigin(req.headers.get("origin"), req.headers.get("host"))) return NextResponse.json({ code: "forbidden" }, { status: 403 });
  const rt = req.cookies.get(RT_COOKIE)?.value;
  if (!rt) { const res = NextResponse.json({ code: "no_session" }, { status: 401, headers: NO_STORE }); clearSession(res); return res; }

  const r = await callBackend("/auth/refresh", { refresh_token: rt }, req);
  if (!r) return NextResponse.json({ code: "unreachable" }, { status: 502, headers: NO_STORE });   // sin red: NO se borra la sesión
  if (!r.ok) { const res = NextResponse.json({ code: "expired" }, { status: 401, headers: NO_STORE }); clearSession(res); return res; }

  const { refresh_token, ...pub } = await r.json();
  const res = NextResponse.json(pub, { headers: NO_STORE });
  if (refresh_token) setSession(res, refresh_token, pub.role);   // null = ventana de gracia: otra pestaña ya recibió el refresh nuevo en la cookie
  return res;
}
