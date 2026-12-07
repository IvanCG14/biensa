import { expect, test } from "@playwright/test";
import { PROMOTOR } from "../helpers/env";
import { startSim } from "../helpers/sim";
import { loadState } from "../helpers/state";
import { login, selectSubject } from "../helpers/ui";

test("el primer Tab ofrece 'Saltar al contenido' y lleva al contenido principal", async ({ page }) => {
  const { user, password } = PROMOTOR();
  await login(page, user, password);
  await expect(page.getByRole("heading", { name: "Monitoreo en tiempo real" })).toBeVisible();
  await page.goto("/monitor");                                             // carga limpia: el foco parte del inicio del documento
  await expect(page.getByRole("heading", { name: "Monitoreo en tiempo real" })).toBeVisible();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "Saltar al contenido" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/#main$/);
});

test("monitor: las gráficas se inspeccionan con el teclado (← → pausan y recorren los puntos)", async ({ page }) => {
  const { code } = loadState();
  const sim = startSim({ count: 20, speed: 2 });
  const { user, password } = PROMOTOR();
  await login(page, user, password);
  await selectSubject(page, code);
  await expect(page.getByText("Enlace en vivo")).toBeVisible();
  await expect(page.locator("div", { has: page.getByRole("heading", { name: "Frecuencia cardiaca (ECG)" }) }).last()).toContainText(/\d{2,3}/, { timeout: 30_000 });

  const chart = page.locator("figure").first();
  await chart.focus();
  await page.keyboard.press("ArrowLeft");
  await expect(page.getByText(/En pausa/).first()).toBeVisible();          // inspeccionar congela la vista
  const readout = page.getByText(/Calidad de señal: \d+/).last();
  await expect(readout).toBeVisible();
  const before = await readout.innerText();
  await page.keyboard.press("ArrowLeft"); await page.keyboard.press("ArrowLeft");
  await expect(readout).not.toHaveText(before);                            // se movió a otro punto
  await page.getByRole("button", { name: "Reanudar" }).click();
  await sim.done.catch(() => undefined);
});

test("los diálogos se cierran con Esc y devuelven el control (confirmación de liberar equipo)", async ({ page }) => {
  const { code } = loadState();
  const { user, password } = PROMOTOR();
  await login(page, user, password);
  await page.goto(`/subjects/${code}`);
  await page.getByRole("button", { name: "Liberar equipo" }).click();
  const dlg = page.getByRole("dialog");
  await expect(dlg).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dlg).toBeHidden();
  await expect(page.getByRole("button", { name: "Liberar equipo" })).toBeVisible();   // no se liberó nada
});

test("paciente: toda la pantalla es alcanzable con Tab y no atrapa el foco", async ({ page }) => {
  const { username, password } = loadState();
  await login(page, username, password!);
  await expect(page.getByRole("heading", { name: "Mi salud" })).toBeVisible();
  await page.goto("/mi-panel");                                            // carga limpia
  await expect(page.getByRole("heading", { name: "Mi salud" })).toBeVisible();
  const seen = new Set<string>();
  for (let i = 0; i < 12; i++) {
    await page.keyboard.press("Tab");
    seen.add(await page.evaluate(() => (document.activeElement?.textContent ?? document.activeElement?.tagName ?? "").trim().slice(0, 30)));
  }
  expect(seen.has("Salir")).toBe(true);                                    // llega al botón de cerrar sesión
  expect(seen.size).toBeGreaterThan(3);                                    // el foco avanza (no queda atrapado)
});
