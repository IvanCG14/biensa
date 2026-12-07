// Paridad es/qu: mismas claves, mismos {placeholders}. Informa claves aún sin traducir (valor idéntico al español).
import { readFileSync } from "node:fs";
const load = (l) => JSON.parse(readFileSync(new URL(`../src/i18n/${l}.json`, import.meta.url), "utf8"));
const flat = (o, p = "") => Object.entries(o).flatMap(([k, v]) => typeof v === "string" ? [[p + k, v]] : flat(v, p + k + "."));
const es = Object.fromEntries(flat(load("es"))), qu = Object.fromEntries(flat(load("qu")));
const ph = (s) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(",");
const SAME_OK = new Set(["app.name", "vitals.bpm", "vitals.ms", "vitals.noData", "consent.body"]);   // marcas/unidades/pendiente legal
let errors = 0;
for (const k of Object.keys(es)) {
  if (!(k in qu)) { console.error(`FALTA en qu: ${k}`); errors++; continue; }
  if (ph(es[k]) !== ph(qu[k])) { console.error(`PLACEHOLDERS distintos en ${k}: es[${ph(es[k])}] qu[${ph(qu[k])}]`); errors++; }
  if (!qu[k].trim()) { console.error(`VACÍA en qu: ${k}`); errors++; }
}
for (const k of Object.keys(qu)) if (!(k in es)) { console.error(`SOBRA en qu: ${k}`); errors++; }
const pending = Object.keys(es).filter((k) => qu[k] === es[k] && !SAME_OK.has(k));
console.log(`[i18n] ${Object.keys(es).length} claves | qu traducidas (borrador): ${Object.keys(es).length - pending.length - SAME_OK.size} | pendientes (aún en español): ${pending.length}`);
if (process.argv.includes("--list-pending")) pending.forEach((k) => console.log("  pendiente:", k));
process.exit(errors ? 1 : 0);
