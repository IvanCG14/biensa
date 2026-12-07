"use client";
import { useEffect, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { useI18n } from "@/i18n";
import { HOME, useAuth } from "@/lib/auth";
import type { Role } from "@/lib/session";

/** Guarda de cliente por rol (la del middleware es solo cortesía; la autorización real es del backend). */
export function RequireRole({ role, children }: { role: Role; children: ReactNode }) {
  const { status, user, error, retry } = useAuth();
  const { t } = useI18n();
  const router = useRouter();
  const wrong = status === "authed" && user && user.role !== role;
  const mustChange = status === "authed" && !!user?.mustChange;      // contraseña temporal: nada funciona hasta cambiarla
  useEffect(() => {
    if (mustChange) router.replace("/change-password");
    else if (wrong && user) router.replace(HOME[user.role]);
  }, [mustChange, wrong, user, router]);

  if (status === "error") return (
    <main className="center"><p role="alert">{error === "offline" ? t("auth.serverUnreachable") : t("common.error")}</p><button className="btn" onClick={retry}>{t("common.retry")}</button></main>);
  if (status !== "authed" || wrong || mustChange) return <main className="center" aria-busy="true"><p>{t("auth.sessionCheck")}</p></main>;
  return <>{children}</>;
}
