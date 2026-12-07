import { expect, test } from "@playwright/test";
import { PROMOTOR } from "../helpers/env";
import { login, logout } from "../helpers/ui";

test("sin sesión, cualquier ruta protegida lleva a /login", async ({ page }) => {
  for (const path of ["/", "/monitor", "/subjects", "/alerts", "/mi-panel"]) {
    await page.goto(path);
    await expect(page).toHaveURL(/\/login/);
  }
});

test("contraseña incorrecta muestra el error y no abre sesión", async ({ page }) => {
  await login(page, PROMOTOR().user, "clave-incorrecta-123", { expectFail: true });
  await expect(page.getByText("Usuario o contraseña incorrectos")).toBeVisible();
  await expect(page).toHaveURL(/\/login/);
});

test("promotor entra a /monitor, no puede abrir /mi-panel y puede salir", async ({ page }) => {
  const { user, password } = PROMOTOR();
  await login(page, user, password);
  await expect(page).toHaveURL(/\/monitor/);
  await expect(page.getByRole("heading", { name: "Monitoreo en tiempo real" })).toBeVisible();
  await page.goto("/mi-panel");                         // área de otro rol: el middleware lo devuelve a su inicio
  await expect(page).toHaveURL(/\/monitor/);
  await logout(page);
});

test("la sesión sobrevive a una recarga (refresh por cookie httpOnly) y no hay tokens en el almacenamiento", async ({ page }) => {
  const { user, password } = PROMOTOR();
  await login(page, user, password);
  await expect(page).toHaveURL(/\/monitor/);
  await page.reload();
  await expect(page.getByRole("heading", { name: "Monitoreo en tiempo real" })).toBeVisible();
  const cookies = await page.context().cookies();
  const rt = cookies.find((c) => c.name === "biensa_rt");
  expect(rt?.httpOnly).toBe(true);
  expect(rt?.sameSite).toBe("Strict");
  const storage = await page.evaluate(() => JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }));
  expect(storage).not.toMatch(/eyJ/);                   // ningún JWT en localStorage/sessionStorage
});
