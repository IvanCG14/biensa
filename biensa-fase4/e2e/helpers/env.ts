export const env = (name: string, fallback?: string): string => {
  const v = process.env[name] ?? fallback;
  if (!v) throw new Error(`Falta la variable de entorno ${name} (ver e2e/.env.example)`);
  return v;
};
export const PROMOTOR = () => ({ user: env("E2E_PROMOTOR_USER", "e2e.promotor"), password: env("E2E_PROMOTOR_PASSWORD") });
export const DEVICE = () => env("E2E_DEVICE", "BIENSA-0001");
export const PATIENT_NEW_PASSWORD = () => env("E2E_PATIENT_NEW_PASSWORD", "Prueba-E2E-2026");
