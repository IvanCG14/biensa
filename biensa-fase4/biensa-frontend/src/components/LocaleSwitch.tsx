"use client";
import { useI18n, type Locale } from "@/i18n";
import { useAuth } from "@/lib/auth";

const LABEL: Record<Locale, string> = { es: "Español", qu: "Kichwa" };

export function LocaleSwitch() {
  const { t, locale } = useI18n();
  const { changeLocale } = useAuth();
  return (
    <div role="group" aria-label={t("common.language")} className="locale">
      {(["es", "qu"] as const).map((l) => (
        <button key={l} type="button" lang={l} aria-pressed={locale === l} onClick={() => void changeLocale(l)}>{LABEL[l]}</button>
      ))}
    </div>
  );
}
