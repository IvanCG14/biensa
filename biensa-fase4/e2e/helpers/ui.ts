import { expect, Page } from "@playwright/test";

/** Inicia sesión y ESPERA a salir de /login (si no, un page.goto posterior aborta la petición en vuelo y la sesión nunca se guarda).
 *  `expectFail`: para probar credenciales incorrectas (se queda en /login). */
export async function login(page: Page, user: string, password: string, opts: { expectFail?: boolean } = {}) {
  await page.goto("/login");
  await page.getByLabel("Usuario").fill(user);
  await page.getByLabel("Contraseña").fill(password);
  await page.getByRole("button", { name: "Ingresar" }).click();
  if (!opts.expectFail) await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 30_000 });
}

export async function logout(page: Page) {
  await page.getByRole("button", { name: "Salir" }).click();
  await expect(page).toHaveURL(/\/login/);
}

export async function selectSubject(page: Page, code: string) {
  await page.getByLabel("Participante").selectOption(code);
}
