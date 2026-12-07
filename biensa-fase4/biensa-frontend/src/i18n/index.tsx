"use client";
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import es from "./es.json";
import qu from "./qu.json";

export type Locale = "es" | "qu";
type Dict = typeof es;
type Paths<T, P extends string = ""> = { [K in keyof T & string]: T[K] extends string ? `${P}${K}` : Paths<T[K], `${P}${K}.`> }[keyof T & string];
export type Key = Paths<Dict>;                       // claves tipadas: un typo en t("...") no compila

const dicts: Record<Locale, Dict> = { es, qu };
// El kichwa no tiene locale Intl consistente en todos los navegadores: fechas y números siguen es-EC.
const INTL_LOCALE: Record<Locale, string> = { es: "es-EC", qu: "es-EC" };

function lookup(d: unknown, key: string): string | undefined {
  let cur: any = d;
  for (const p of key.split(".")) cur = cur?.[p];
  return typeof cur === "string" ? cur : undefined;
}

type Ctx = { locale: Locale; setLocale: (l: Locale) => void; t: (k: Key, params?: Record<string, string | number>) => string;
             fmtDate: (d: Date | string) => string; fmtNum: (n: number, digits?: number) => string };
const I18nCtx = createContext<Ctx | null>(null);

export function I18nProvider({ initial = "es", children }: { initial?: Locale; children: ReactNode }) {
  const [locale, setLocale] = useState<Locale>(initial);          // el AuthProvider lo fija con el locale de /auth/me
  useEffect(() => { document.documentElement.lang = locale; }, [locale]);   // lectores de pantalla: es / qu
  const t = useCallback((k: Key, params?: Record<string, string | number>) => {
    const s = lookup(dicts[locale], k) ?? lookup(dicts.es, k) ?? k;   // respaldo en español, nunca texto vacío
    return params ? s.replace(/\{(\w+)\}/g, (_, n) => String(params[n] ?? `{${n}}`)) : s;
  }, [locale]);
  const value = useMemo<Ctx>(() => ({
    locale, setLocale, t,
    fmtDate: (d) => new Intl.DateTimeFormat(INTL_LOCALE[locale], { dateStyle: "medium", timeStyle: "short" }).format(new Date(d)),
    fmtNum: (n, digits = 0) => new Intl.NumberFormat(INTL_LOCALE[locale], { maximumFractionDigits: digits }).format(n),
  }), [locale, t]);
  return <I18nCtx.Provider value={value}>{children}</I18nCtx.Provider>;
}

export function useI18n(): Ctx {
  const c = useContext(I18nCtx);
  if (!c) throw new Error("useI18n fuera de I18nProvider");
  return c;
}
