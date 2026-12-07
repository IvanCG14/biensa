import { APIRequestContext } from "@playwright/test";
import { DEVICE, PROMOTOR } from "./env";

/** Deja libre el equipo de pruebas antes del flujo. Falla con un mensaje ACCIONABLE si está ocupado fuera del alcance de e2e.promotor. */
export async function ensureDeviceFree(request: APIRequestContext) {
  const { user, password } = PROMOTOR();
  const lr = await request.post("/api/v1/auth/login", { data: { username: user, password } });
  if (!lr.ok()) throw new Error(`Login por API falló (${lr.status()}): ¿ejecutaste app.cli_seed y exportaste E2E_PROMOTOR_PASSWORD?`);
  const headers = { Authorization: `Bearer ${(await lr.json()).access_token}` };
  const rows = (await (await request.get("/api/v1/devices", { headers })).json()) as Array<{ device_id: string; subject_code: string | null }>;
  const row = rows.find((r) => r.device_id === DEVICE());
  if (!row) {
    throw new Error(`El equipo ${DEVICE()} no es visible para ${user}: está asignado a un participante FUERA de su alcance (p. ej. uno creado a mano). ` +
      `Usa un equipo dedicado a las pruebas: export E2E_DEVICE=BIENSA-9020`);
  }
  if (row.subject_code) await request.delete(`/api/v1/subjects/${row.subject_code}/assignment`, { headers });
}
