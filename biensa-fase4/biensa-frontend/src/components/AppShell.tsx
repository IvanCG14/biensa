"use client";
import type { ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useI18n, type Key } from "@/i18n";
import { useAuth } from "@/lib/auth";
import { LocaleSwitch } from "./LocaleSwitch";

export type NavItem = { href: string; label: Key };

export function AppShell({ nav, right, children }: { nav: NavItem[]; right?: ReactNode;children: ReactNode }) {
  const { t } = useI18n();
  const { user, logout, idleLeft } = useAuth();
  const path = usePathname();
  return (
    <>
      <a className="skip" href="#main">{t("common.skipToContent")}</a>
      {idleLeft !== null && (
        <div className="banner banner--idle" role="status" aria-live="polite">{t("auth.idleWarning")} <span aria-hidden="true">{idleLeft} s</span></div>
      )}
      <header className="shell-header">
        <strong className="brand">{t("app.name")}</strong>
        <nav aria-label={t("app.name")}>
          {nav.map((n) => <Link key={n.href} href={n.href} aria-current={path.startsWith(n.href) ? "page" : undefined}>{t(n.label)}</Link>)}
        </nav>
        {right}
        <span className="who">{user ? t(user.role === "promotor" ? "role.promotor" : "role.paciente") : ""}</span>
        <LocaleSwitch />
        <button className="btn btn--ghost" onClick={() => void logout()}>{t("auth.logout")}</button>
      </header>
      <main id="main" className="content">{children}</main>
    </>
  );
}
