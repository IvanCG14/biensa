"use client";
import { useSyncExternalStore } from "react";
import { useI18n } from "@/i18n";
import { useRuntimeConfig } from "@/lib/runtime-config";

function subscribe(cb: () => void) {
  window.addEventListener("online", cb); window.addEventListener("offline", cb);
  return () => { window.removeEventListener("online", cb); window.removeEventListener("offline", cb); };
}
/** navigator.onLine solo detecta pérdida de interfaz de red; el estado del enlace con el servidor (WS) se añade en 4.3. */
export function useOnline(): boolean {
  return useSyncExternalStore(subscribe, () => navigator.onLine, () => true);
}

export function Banners() {
  const { t, locale } = useI18n();
  const online = useOnline();
  const { quDraftBanner } = useRuntimeConfig();
  return (
    <div className="banners" role="status" aria-live="polite">
      {!online && <div className="banner banner--offline">{t("common.offline")}</div>}
      {locale === "qu" && quDraftBanner && <div className="banner banner--draft">{t("banner.draftQu")}</div>}
    </div>
  );
}
