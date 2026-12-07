import { NextRequest, NextResponse } from "next/server";
import { callBackend, sameOrigin, setSession } from "@/lib/server/session";

export const dynamic = "force-dynamic";
const NO_STORE = { "Cache-Control": "no-store" };

export async function POST(req: NextRequest) {
  if (!sameOrigin(req.headers.get("origin"), req.headers.get("host"))) return NextResponse.json({ code: "forbidden" }, { status: 403 });
  let body: { username?: unknown; password?: unknown };
  try { body = await req.json(); } catch { return NextResponse.json({ code: "bad_request" }, { status: 400 }); }
  if (typeof body.username !== "string" || typeof body.password !== "string") return NextResponse.json({ code: "bad_request" }, { status: 400 });

  const r = await callBackend("/auth/login", { username: body.username, password: body.password }, req);
  if (!r) return NextResponse.json({ code: "unreachable" }, { status: 502, headers: NO_STORE });
  if (!r.ok) return NextResponse.json({ code: r.status === 429 ? "locked" : r.status === 401 ? "invalid" : "error" }, { status: r.status, headers: NO_STORE });

  const { refresh_token, ...pub } = await r.json();       // el refresh NO sale hacia el navegador por el cuerpo
  const res = NextResponse.json(pub, { headers: NO_STORE });
  setSession(res, refresh_token, pub.role);
  return res;
}
