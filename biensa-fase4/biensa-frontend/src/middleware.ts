import { NextResponse, type NextRequest } from "next/server";

// Redirección de cortesía (UX) según el marcador de sesión. La AUTORIZACIÓN real la hace el backend con el JWT.
const HOME = { promotor: "/monitor", paciente: "/mi-panel" } as const;
const AREA: Record<keyof typeof HOME, string[]> = { promotor: ["/monitor", "/subjects", "/alerts", "/devices"], paciente: ["/mi-panel"] };

export function middleware(req: NextRequest) {
  const mark = req.cookies.get("biensa_s")?.value;
  const role = mark === "promotor" || mark === "paciente" ? mark : null;
  const { pathname } = req.nextUrl;
  const go = (to: string) => NextResponse.redirect(new URL(to, req.url));

  if (pathname === "/login") return role ? go(HOME[role]) : NextResponse.next();
  if (!role) return go("/login");
  if (pathname === "/") return go(HOME[role]);
  const other = role === "promotor" ? "paciente" : "promotor";
  if (AREA[other].some((p) => pathname === p || pathname.startsWith(p + "/"))) return go(HOME[role]);
  return NextResponse.next();
}

export const config = { matcher: ["/((?!api|_next|favicon.ico|.*\\..*).*)"] };
