import type { ReactNode } from "react";
import "./globals.css";
import { I18nProvider } from "@/i18n";
import { AuthProvider } from "@/lib/auth";
import { Banners } from "@/components/Banners";
import { RuntimeConfigProvider } from "@/lib/runtime-config";

export const metadata = { title: "Biensa", description: "Tamizaje cardiovascular comunitario" };
export const dynamic = "force-dynamic";                 // el entorno se lee por petición
export const viewport = { width: "device-width", initialScale: 1 };

export default function RootLayout({ children }: { children: ReactNode }) {
  const cfg = {
    quDraftBanner: process.env.QU_DRAFT_BANNER !== "false",               // ocultar al aprobar la traducción: QU_DRAFT_BANNER=false
    consentLegalPending: process.env.CONSENT_LEGAL_PENDING !== "false",   // ocultar al validar el texto legal
    consentVersion: process.env.CONSENT_VERSION ?? "0.1-borrador",
  };
  return (
    <html lang="es">
      <body>
        <RuntimeConfigProvider value={cfg}>
          <I18nProvider>
            <AuthProvider>
              <Banners />
              {children}
            </AuthProvider>
          </I18nProvider>
        </RuntimeConfigProvider>
      </body>
    </html>
  );
}
