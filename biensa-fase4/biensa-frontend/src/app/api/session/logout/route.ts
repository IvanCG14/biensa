import { NextRequest, NextResponse } from "next/server";
import { RT_COOKIE, callBackend, clearSession, sameOrigin } from "@/lib/server/session";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  if (!sameOrigin(req.headers.get("origin"), req.headers.get("host"))) return NextResponse.json({ code: "forbidden" }, { status: 403 });
  const rt = req.cookies.get(RT_COOKIE)?.value;
  if (rt) await callBackend("/auth/logout", { refresh_token: rt }, req);      // mejor esfuerzo; la cookie se borra siempre
  const res = new NextResponse(null, { status: 204, headers: { "Cache-Control": "no-store" } });
  clearSession(res);
  return res;
}
