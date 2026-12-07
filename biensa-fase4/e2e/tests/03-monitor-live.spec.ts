import { expect, test } from "@playwright/test";
import { PROMOTOR } from "../helpers/env";
import { startSim } from "../helpers/sim";
import { loadState } from "../helpers/state";
import { login, selectSubject } from "../helpers/ui";

test("monitor en vivo: enlace, equipo, signos, alerta con confirmación y pausa", async ({ page }) => {
  const { code } = loadState();
  // 45 registros a 1 Hz: movimiento en s=2..6 y taquicardia en s=8..30
  const sim = startSim({ count: 45, speed: 1, emgFrom: 2, emgTo: 6, tachyFrom: 8, tachyTo: 30 });

  const { user, password } = PROMOTOR();
  await login(page, user, password);
  await expect(page.getByRole("heading", { name: "Monitoreo en tiempo real" })).toBeVisible();
  await selectSubject(page, code);

  await expect(page.getByText("Enlace en vivo")).toBeVisible();
  await expect(page.getByText(/^Conectado/).first()).toBeVisible();   // anclado: la <option> «V25 · BIENSA-9020 · Conectado» está oculta y no empieza así
  const hr = page.locator("div", { has: page.getByRole("heading", { name: "Frecuencia cardiaca (ECG)" }) }).last();
  await expect(hr).toContainText(/\d{2,3}/);                              // llegó un valor numérico

  const alert = page.getByRole("alert").filter({ hasText: "Nueva alerta" });
  await expect(alert.first()).toBeVisible({ timeout: 40_000 });
  await expect(alert.first()).toContainText("Frecuencia cardiaca alta");  // el promotor SÍ ve el tipo
  await alert.first().getByRole("button", { name: "Confirmar atención" }).click();
  await expect(alert.first()).toBeHidden();

  await page.getByRole("button", { name: "Pausar" }).click();
  await expect(page.getByText(/En pausa/).first()).toBeVisible();
  await page.getByRole("button", { name: "Reanudar" }).click();
  await expect(page.getByText(/En pausa/)).toBeHidden();

  sim.proc.kill();
  await sim.done.catch(() => undefined);
  await expect(page.getByText(/^Sin conexión/).first()).toBeVisible({ timeout: 70_000 });   // LWT al terminar el simulador
});

test("la página /alerts lista alertas y permite filtrar por estado", async ({ page }) => {
  const { user, password } = PROMOTOR();
  await login(page, user, password);
  await page.getByRole("link", { name: "Alertas", exact: true }).first().click();
  await expect(page.getByRole("heading", { name: "Alertas" })).toBeVisible();
  await page.getByLabel("Estado").selectOption("all");
  await expect(page.getByRole("table").or(page.getByText("No hay alertas con estos filtros"))).toBeVisible();   // tabla o estado vacío
});
