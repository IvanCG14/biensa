import AxeBuilder from "@axe-core/playwright";
import { expect, Page, test, TestInfo } from "@playwright/test";
import { PROMOTOR } from "../helpers/env";
import { loadState } from "../helpers/state";
import { login, logout } from "../helpers/ui";

// Falla con violaciones SERIOUS/CRITICAL (WCAG 2.0/2.1 A y AA). Las moderate/minor se adjuntan al informe sin fallar.
const TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"];

async function audit(page: Page, name: string, info: TestInfo) {
  await page.waitForLoadState("networkidle");
  const res = await new AxeBuilder({ page }).withTags(TAGS).analyze();
  const summary = res.violations.map((v) => ({ id: v.id, impact: v.impact, help: v.help, nodes: v.nodes.slice(0, 3).map((n) => n.target.join(" ")) }));
  await info.attach(`axe-${name}.json`, { body: JSON.stringify(summary, null, 2), contentType: "application/json" });
  const blocking = summary.filter((v) => v.impact === "serious" || v.impact === "critical");
  expect(blocking, `${name}: violaciones de accesibilidad\n${JSON.stringify(blocking, null, 2)}`).toHaveLength(0);
}

test("login (es y qu)", async ({ page }, info) => {
  await page.goto("/login");
  await expect(page.getByRole("heading", { name: "Ingresa a Biensa" })).toBeVisible();
  await audit(page, "login-es", info);
  await page.getByRole("button", { name: "Kichwa" }).click();
  await expect(page.locator("html")).toHaveAttribute("lang", "qu");
  await audit(page, "login-qu", info);
});

test("pantallas del promotor", async ({ page }, info) => {
  const { code } = loadState();
  const { user, password } = PROMOTOR();
  await login(page, user, password);
  for (const [name, path, heading] of [["monitor", "/monitor", "Monitoreo en tiempo real"], ["participantes", "/subjects", "Participantes"],
      ["nuevo", "/subjects/new", "Nuevo participante"], ["ficha", `/subjects/${code}`, code], ["alertas", "/alerts", "Alertas"], ["equipos", "/devices", "Equipos"]]) {
    await page.goto(path);
    await expect(page.getByRole("heading", { name: heading, exact: true }).first()).toBeVisible();
    await audit(page, name, info);
  }
  await logout(page);
});

test("vista del paciente", async ({ page }, info) => {
  const { username, password } = loadState();
  await login(page, username, password!);
  await expect(page.getByRole("heading", { name: "Mi salud" })).toBeVisible();
  await audit(page, "mi-panel", info);
});
