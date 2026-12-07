"use client";
import { createContext, useContext, type ReactNode } from "react";

/** Configuración de ENTORNO leída por el servidor en cada petición (no se congela en el build: basta reiniciar el contenedor). */
export type RuntimeConfig = { quDraftBanner: boolean; consentLegalPending: boolean; consentVersion: string };
const Ctx = createContext<RuntimeConfig>({ quDraftBanner: true, consentLegalPending: true, consentVersion: "0.1-borrador" });
export const RuntimeConfigProvider = ({ value, children }: { value: RuntimeConfig; children: ReactNode }) => <Ctx.Provider value={value}>{children}</Ctx.Provider>;
export const useRuntimeConfig = () => useContext(Ctx);
