// Hoja de revisión del kichwa para hablantes/promotores. Uso:
//   node scripts/i18n-review-export.mjs                -> i18n-review/paciente.csv (solo textos que ve el PACIENTE, en orden de prioridad)
//   node scripts/i18n-review-export.mjs --all          -> i18n-review/todo.csv
// CSV con ';' y BOM UTF-8: abre bien en Excel/LibreOffice en español. Columnas: clave;es;qu;estado;notas
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const read = (l) => JSON.parse(readFileSync(new URL(`../src/i18n/${l}.json`, import.meta.url), "utf8"));
const flat = (o, p = "") => Object.entries(o).flatMap(([k, v]) => typeof v === "string" ? [[p + k, v]] : flat(v, p + k + "."));
const es = Object.fromEntries(flat(read("es"))), qu = Object.fromEntries(flat(read("qu")));
const all = process.argv.includes("--all");

const root = fileURLToPath(new URL("../src/", import.meta.url));      // correcto en Windows (rutas con espacios o unidad)
const walk = (d) => readdirSync(d).flatMap((f) => { const p = join(d, f); return statSync(p).isDirectory() ? walk(p) : [p]; });
const PATIENT_FILES = [/[\\/]app[\\/]\(paciente\)[\\/]/, /[\\/]app[\\/]login[\\/]/, /[\\/]app[\\/]change-password[\\/]/,
  /[\\/]components[\\/](AppShell|Banners|LocaleSwitch|RequireRole|PatientTrend)\.tsx$/];
const used = new Set();
for (const f of walk(root).filter((f) => /\.tsx?$/.test(f) && PATIENT_FILES.some((r) => r.test(f)))) {
  const s = readFileSync(f, "utf8");
  for (const m of s.matchAll(/\bt\(\s*"([A-Za-z0-9_.]+)"/g)) used.add(m[1]);
  for (const m of s.matchAll(/\?\s*"([a-z]+\.[A-Za-z0-9_.]+)"\s*:\s*"([a-z]+\.[A-Za-z0-9_.]+)"/g)) { used.add(m[1]); used.add(m[2]); }
}
["vitals.bpm", "alert.disclaimer"].forEach((k) => used.add(k));      // se muestran al paciente desde la página
const CLINICAL = /^(patient\.(noticeBody|noticeTitle|emergency|adjust)|alert\.disclaimer)$/;
const LEGAL = /^consent\./;

const keys = Object.keys(es).filter((k) => all || used.has(k)).sort((a, b) =>
  (b.startsWith("patient.") - a.startsWith("patient.")) || a.localeCompare(b));
const esc = (v) => `"${String(v).replace(/"/g, '""')}"`;
const rows = [["clave", "es", "qu", "estado", "notas"]];
for (const k of keys) {
  const ph = [...es[k].matchAll(/\{(\w+)\}/g)].map((m) => `{${m[1]}}`);
  const notes = [ph.length ? `Conservar tal cual: ${ph.join(" ")}` : "", CLINICAL.test(k) ? "Texto de SALUD: validar también con personal clínico" : "", LEGAL.test(k) ? "Texto LEGAL: validar con asesoría jurídica" : ""].filter(Boolean).join(" · ");
  rows.push([k, es[k], qu[k] === es[k] ? "" : qu[k], qu[k] === es[k] ? "pendiente" : "borrador", notes]);
}
mkdirSync(new URL("../i18n-review/", import.meta.url), { recursive: true });
const out = new URL(`../i18n-review/${all ? "todo" : "paciente"}.csv`, import.meta.url);
writeFileSync(out, "\uFEFF" + rows.map((r) => r.map(esc).join(";")).join("\r\n") + "\r\n");
console.log(`${keys.length} textos -> i18n-review/${all ? "todo" : "paciente"}.csv (pendientes: ${rows.filter((r) => r[3] === "pendiente").length})`);
