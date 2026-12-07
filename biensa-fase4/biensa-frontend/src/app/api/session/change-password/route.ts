import { NextRequest, NextResponse } from "next/server";
import { callBackend, sameOrigin, setSession } from "@/lib/server/session";

export const dynamic = "force-dynamic";
const NO_STORE = { "Cache-Control": "no-store" };

/** El backend revoca todas las sesiones y entrega un refresh NUEVO: este handler lo guarda en la cookie httpOnly. */
export async function POST(req: NextRequest) {
  if (!sameOrigin(req.headers.get("origin"), req.headers.get("host"))) return NextResponse.json({ code: "forbidden" }, { status: 403 });
  const auth = req.headers.get("authorization");
  if (!auth?.startsWith("Bearer ")) return NextResponse.json({ code: "unauthorized" }, { status: 401 });
  let body: { current_password?: unknown; new_password?: unknown };
  try { body = await req.json(); } catch { return NextResponse.json({ code: "bad_request" }, { status: 400 }); }
  if (typeof body.current_password !== "string" || typeof body.new_password !== "string") return NextResponse.json({ code: "bad_request" }, { status: 400 });

  const r = await callBackend("/auth/change-password", { current_password: body.current_password, new_password: body.new_password }, req, { authorization: auth });
  if (!r) return NextResponse.json({ code: "unreachable" }, { status: 502, headers: NO_STORE });
  if (!r.ok) {
    const j = (await r.json().catch(() => null)) as { detail?: unknown } | null;
    const d = j?.detail && typeof j.detail === "object" ? j.detail : { code: r.status === 401 ? "unauthorized" : "error" };
    return NextResponse.json(d, { status: r.status, headers: NO_STORE });
  }
  const { refresh_token, ...pub } = await r.json();
  const res = NextResponse.json(pub, { headers: NO_STORE });
  setSession(res, refresh_token, pub.role);
  return res;
}
