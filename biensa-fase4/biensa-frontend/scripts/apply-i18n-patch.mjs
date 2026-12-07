// Uso: node scripts/apply-i18n-patch.mjs i18n-patches/4.3.json
// "add": agrega SOLO claves que faltan en es y qu (qu recibe el texto en español = pendiente de traducir; nunca pisa traducciones existentes).
// "setEs": corrige claves en es; en qu solo si aún valía lo mismo que el es anterior (o sea, no estaba traducida).
import { readFileSync, writeFileSync } from "node:fs";
const patch = JSON.parse(readFileSync(process.argv[2], "utf8"));
const file = (l) => new URL(`../src/i18n/${l}.json`, import.meta.url);
const es = JSON.parse(readFileSync(file("es"), "utf8")), qu = JSON.parse(readFileSync(file("qu"), "utf8"));
const addMissing = (dst, src) => { for (const [k, v] of Object.entries(src)) {
  if (v && typeof v === "object") { dst[k] ??= {}; addMissing(dst[k], v); } else if (!(k in dst)) dst[k] = v; } };
const get = (o, p) => p.split(".").reduce((a, k) => a?.[k], o);
const put = (o, p, v) => { const ks = p.split("."); const last = ks.pop(); ks.reduce((a, k) => (a[k] ??= {}), o)[last] = v; };
addMissing(es, patch.add ?? {}); addMissing(qu, patch.add ?? {});
for (const [p, v] of Object.entries(patch.setEs ?? {})) { const old = get(es, p); put(es, p, v); if (get(qu, p) === old) put(qu, p, v); }
writeFileSync(file("es"), JSON.stringify(es, null, 2) + "\n"); writeFileSync(file("qu"), JSON.stringify(qu, null, 2) + "\n");
console.log("parche aplicado");
