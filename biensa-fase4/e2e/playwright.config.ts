import { defineConfig } from "@playwright/test";

// Un solo worker y archivos en orden alfabético (01-…, 02-…): las pruebas comparten el participante creado en 02 (ver helpers/state.ts).
export default defineConfig({
  testDir: "./tests",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 120_000,
  expect: { timeout: 15_000 },
  reporter: [["list"], ["html", { open: "never" }]],
  use: {
    baseURL: process.env.E2E_BASE_URL ?? "https://localhost",
    ignoreHTTPSErrors: true,                 // Caddy usa su CA interna en desarrollo
    channel: 'chrome',
    locale: "es-EC",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [{ name: "chromium", use: { browserName: "chromium" } }],
});
