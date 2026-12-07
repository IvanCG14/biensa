import type { ReactNode } from "react";
export const Badge = ({ tone, children }: { tone: "ok" | "off" | "warn"; children: ReactNode }) => <span className={`badge badge--${tone}`}>{children}</span>;
