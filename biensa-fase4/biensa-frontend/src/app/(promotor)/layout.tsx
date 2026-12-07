"use client";
import type { ReactNode } from "react";
import { AlertBell } from "@/components/AlertBell";
import { AppShell, type NavItem } from "@/components/AppShell";
import { RequireRole } from "@/components/RequireRole";

const NAV: NavItem[] = [
  { href: "/monitor", label: "nav.monitor" },
  { href: "/subjects", label: "nav.subjects" },
  { href: "/alerts", label: "nav.alerts" },
  { href: "/devices", label: "nav.devices" },
];

export default function PromotorLayout({ children }: { children: ReactNode }) {
  return <RequireRole role="promotor"><AppShell nav={NAV} right={<AlertBell />}>{children}</AppShell></RequireRole>;
}
