"use client";
import type { ReactNode } from "react";
import { AppShell, type NavItem } from "@/components/AppShell";
import { RequireRole } from "@/components/RequireRole";

const NAV: NavItem[] = [{ href: "/mi-panel", label: "nav.myPanel" }];

export default function PacienteLayout({ children }: { children: ReactNode }) {
  return <RequireRole role="paciente"><AppShell nav={NAV}>{children}</AppShell></RequireRole>;
}
