import { expect, test } from "@playwright/test";
import { makeCedula } from "../helpers/cedula";
import { DEVICE, PATIENT_NEW_PASSWORD, PROMOTOR } from "../helpers/env";
import { startSim } from "../helpers/sim";
import { ensureDeviceFree } from "../helpers/api";
import { saveState } from "../helpers/state";
import { login, logout } from "../helpers/ui";

test("promotor da de alta, asigna equipo y habilita acceso; el paciente cambia su contraseña temporal", async ({ page, request }) => {
  // El equipo se registra en la BD al publicar su primer mensaje: lo hacemos antes de asignarlo.
  await startSim({ count: 3 }).done;
  await ensureDeviceFree(request);                                          // si quedó asignado de una corrida anterior, lo libera

  const { user, password } = PROMOTOR();
  await login(page, user, password);
  await page.getByRole("link", { name: "Participantes" }).click();
  await page.getByRole("link", { name: "Nuevo participante" }).click();

  await page.getByLabel("Nombres y apellidos").fill("Persona Prueba E2E");
  await page.getByLabel("Número de documento").fill("1234567890");        // cédula inválida a propósito
  await page.getByLabel("Nombres y apellidos").click();                   // sale del campo
  await expect(page.getByText("La cédula no es válida")).toBeVisible();
  await page.getByLabel("Número de documento").fill(makeCedula());
  await page.getByLabel("Comunidad").selectOption("E2E-01");
  await expect(page.getByRole("button", { name: "Guardar" })).toBeDisabled();     // sin consentimiento no se puede guardar
  await page.getByLabel("La persona leyó y aceptó el tratamiento de sus datos").check();
  await page.getByRole("button", { name: "Guardar" }).click();

  const msg = await page.getByText(/Participante registrado con el código V\d+/).innerText();
  const code = /(V\d+)/.exec(msg)![1];
  await page.getByRole("link", { name: "Ir a la ficha" }).click();
  await expect(page.getByRole("heading", { name: code })).toBeVisible();

  await page.getByLabel("Elegir equipo").selectOption(DEVICE());
  await page.getByRole("button", { name: "Asignar equipo" }).click();
  await expect(page.getByRole("button", { name: "Liberar equipo" })).toBeVisible();

  await page.getByRole("button", { name: "Habilitar acceso" }).click();
  const dlg = page.getByRole("dialog");
  await expect(dlg.getByRole("heading", { name: "Contraseña temporal" })).toBeVisible();
  const username = await dlg.locator("code").first().innerText();
  const temp = await dlg.locator("code.big").innerText();
  await page.keyboard.press("Escape");                                    // diálogo persistente: Esc no debe cerrarlo
  await expect(dlg).toBeVisible();
  await dlg.getByRole("button", { name: "Ya la entregué" }).click();
  await expect(dlg).toBeHidden();
  saveState({ code, username, tempPassword: temp });
  await logout(page);

  // Paciente: ingreso con contraseña temporal -> cambio obligatorio -> /mi-panel
  await login(page, username, temp);
  await expect(page).toHaveURL(/\/change-password/);
  await page.goto("/mi-panel");
  await expect(page).toHaveURL(/\/change-password/);                      // nada funciona hasta cambiarla
  await page.getByLabel("Contraseña actual (o temporal)").fill(temp);
  await page.getByLabel("Nueva contraseña", { exact: true }).fill("12345678");
  await page.getByLabel("Repite la nueva contraseña").fill("12345678");
  await page.getByRole("button", { name: "Guardar contraseña" }).click();
  await expect(page.getByText("Es demasiado común o repetitiva")).toBeVisible();   // política de contraseñas
  await page.getByLabel("Contraseña actual (o temporal)").fill(temp);
  await page.getByLabel("Nueva contraseña", { exact: true }).fill(PATIENT_NEW_PASSWORD());
  await page.getByLabel("Repite la nueva contraseña").fill(PATIENT_NEW_PASSWORD());
  await page.getByRole("button", { name: "Guardar contraseña" }).click();
  await expect(page).toHaveURL(/\/mi-panel/);
  await expect(page.getByRole("heading", { name: "Mi salud" })).toBeVisible();
  saveState({ code, username, tempPassword: temp, password: PATIENT_NEW_PASSWORD() });
});
