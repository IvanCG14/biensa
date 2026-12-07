import { expect, test } from "@playwright/test";
import { startSim } from "../helpers/sim";
import { loadState } from "../helpers/state";
import { login } from "../helpers/ui";

// Etiquetas/campos que NUNCA deben llegar al paciente (ni en pantalla, ni por REST, ni por WebSocket).
const FORBIDDEN_WIRE = /HR_HIGH|HR_LOW|IRREGULAR|PPG_MISMATCH|STORED_OFFLINE|"rr_ms"|"rr_cv"|"emg_rms"|"hr_ppg_bpm"|"mask"|"device_id"|"rssi"/;
const FORBIDDEN_SCREEN = /Frecuencia cardiaca (alta|baja)|Ritmo irregular|HR_HIGH|IRREGULAR/i;

test("el paciente ve un aviso neutro y nunca etiquetas ni datos clínicos", async ({ page }) => {
  const { username, password, code } = loadState();
  const wire: string[] = [];
  page.on("response", async (r) => { if (/\/api\/v1\//.test(r.url()) && r.request().resourceType() !== "document") wire.push(await r.text().catch(() => "")); });
  page.on("websocket", (ws) => ws.on("framereceived", (f) => wire.push(String(f.payload))));

  const sim = startSim({ count: 40, speed: 1, tachyFrom: 3, tachyTo: 25 });
  await login(page, username, password!);
  await expect(page.getByRole("heading", { name: "Mi salud" })).toBeVisible();
  await expect(page.getByText("Tu código: " + code)).toBeVisible();
  await expect(page.getByText("Conectado")).toBeVisible({ timeout: 30_000 });

  const notice = page.getByRole("alert").filter({ hasText: "Tu equipo detectó un valor fuera de lo habitual" });
  await expect(notice).toBeVisible({ timeout: 40_000 });
  await expect(notice).not.toContainText(/\d/);                           // el aviso no lleva cifras
  await expect(page.locator("body")).not.toContainText(FORBIDDEN_SCREEN);
  await expect(page.getByText(/llama al 911/)).toBeVisible();            // mensaje de emergencia siempre visible

  await sim.done.catch(() => undefined);
  expect(wire.length).toBeGreaterThan(0);
  const leaked = wire.filter((w) => FORBIDDEN_WIRE.test(w));
  expect(leaked, `Datos clínicos filtrados al paciente:\n${leaked.slice(0, 2).join("\n")}`).toHaveLength(0);
  expect(wire.some((w) => w.includes('"type":"alert"'))).toBe(true);     // sí recibió el evento neutro
});

test("el paciente no puede abrir pantallas del promotor", async ({ page, request }) => {
  const { username, password } = loadState();
  await login(page, username, password!);
  await expect(page).toHaveURL(/\/mi-panel/);
  for (const path of ["/monitor", "/subjects", "/alerts", "/devices"]) {
    await page.goto(path);
    await expect(page).toHaveURL(/\/mi-panel/);
  }
  const r = await request.get("/api/v1/subjects");                        // sin token: 401 (el aislamiento con token está en integration/)
  expect(r.status()).toBe(401);
});
