import { expect, test } from "@playwright/test";
import { PROMOTOR } from "../helpers/env";
import { loadState } from "../helpers/state";
import { login } from "../helpers/ui";

// Va al final: suprime al participante que usaron las pruebas anteriores.
test("supresión LOPDP: validaciones, borrado y efectos sobre el paciente", async ({ page }) => {
  const { code, username, password } = loadState();
  const { user, password: pw } = PROMOTOR();
  await login(page, user, pw);
  await page.goto(`/subjects/${code}`);
  await expect(page.getByRole("button", { name: "Ver identidad" })).toBeVisible();

  await page.getByRole("button", { name: "Ver identidad" }).click();      // lectura auditada
  await expect(page.getByText("Persona Prueba E2E")).toBeVisible();
  await page.getByRole("button", { name: "Cerrar" }).click();

  await page.getByRole("button", { name: "Eliminar datos personales" }).click();
  const dlg = page.getByRole("dialog");
  const erase = dlg.getByRole("button", { name: "Eliminar datos personales" });
  await expect(erase).toBeDisabled();                                      // sin motivo, código ni contraseña
  await dlg.getByLabel(/Motivo/).fill("Prueba E2E de supresión por solicitud de la persona");
  await dlg.getByLabel(/Escribe el código/).fill("V99999");
  await dlg.getByLabel("Tu contraseña").fill(pw);
  await expect(erase).toBeDisabled();                                      // el código no coincide
  await dlg.getByLabel(/Escribe el código/).fill(code);
  await dlg.getByLabel("Tu contraseña").fill("contraseña-incorrecta");
  await erase.click();
  await expect(dlg.getByText("Contraseña incorrecta")).toBeVisible();      // reautenticación; nada se borró
  await dlg.getByLabel("Tu contraseña").fill(pw);
  await erase.click();

  await expect(page.getByText("Retirado").first()).toBeVisible();
  await expect(page.getByText(/Datos personales eliminados/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Ver identidad" })).toHaveCount(0);

  // El paciente suprimido ya no puede ingresar
  await page.context().clearCookies();
  await login(page, username, password!, { expectFail: true });
  await expect(page.getByText("Usuario o contraseña incorrectos")).toBeVisible();
  await expect(page).toHaveURL(/\/login/);
});
