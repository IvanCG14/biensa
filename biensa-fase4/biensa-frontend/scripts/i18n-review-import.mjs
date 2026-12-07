// Importa la hoja revisada. Uso: node scripts/i18n-review-import.mjs i18n-review/paciente.csv
// Solo escribe la columna `qu` cuando tiene texto y es distinta del español; exige los mismos {placeholders}. No toca es.json.
import { readFileSync, writeFileSync } from "node:fs";

function parseCsv(text, sep) {
  const rows = []; let row = [], cur = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; }
    else if (c === '"') q = true;
    else if (c === sep) { row.push(cur); cur = ""; }
    else if (c === "\n" || c === "\r") { if (c === "\r" && text[i + 1] === "\n") i++; row.push(cur); cur = ""; if (row.some((x) => x !== "")) rows.push(row); row = []; }
    else cur += c;
  }
  if (cur !== "" || row.length) { row.push(cur); rows.push(row); }
  return rows;
}
const file = process.argv[2]; if (!file) { console.error("falta el archivo CSV"); process.exit(2); }
let text = readFileSync(file, "utf8").replace(/^\uFEFF/, "");
const sep = text.split(/\r?\n/)[0].includes(";") ? ";" : ",";
const [head, ...body] = parseCsv(text, sep);
const col = (n) => head.map((h) => h.trim().toLowerCase()).indexOf(n);
const [iK, iQ] = [col("clave"), col("qu")];
if (iK < 0 || iQ < 0) { console.error("el CSV debe tener las columnas clave y qu"); process.exit(2); }

const qPath = new URL("../src/i18n/qu.json", import.meta.url), ePath = new URL("../src/i18n/es.json", import.meta.url);
const qu = JSON.parse(readFileSync(qPath, "utf8")), es = JSON.parse(readFileSync(ePath, "utf8"));
const get = (o, p) => p.split(".").reduce((a, k) => a?.[k], o);
const put = (o, p, v) => { const ks = p.split("."); const l = ks.pop(); ks.reduce((a, k) => a[k], o)[l] = v; };
const ph = (s) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(",");
let applied = 0, skipped = 0, errors = 0;
for (const r of body) {
  const key = (r[iK] ?? "").trim(), val = (r[iQ] ?? "").trim();
  if (!key || !val) { skipped++; continue; }
  const base = get(es, key);
  if (typeof base !== "string") { console.error(`CLAVE DESCONOCIDA: ${key}`); errors++; continue; }
  if (val === base || val === get(qu, key)) { skipped++; continue; }
  if (ph(val) !== ph(base)) { console.error(`PLACEHOLDERS distintos en ${key}: debe llevar [${ph(base)}]`); errors++; continue; }
  put(qu, key, val); applied++;
}
if (errors) { console.error(`\n${errors} error(es): NO se escribió nada. Corrige el CSV y reintenta.`); process.exit(1); }
writeFileSync(qPath, JSON.stringify(qu, null, 2) + "\n");
console.log(`aplicadas: ${applied} | sin cambios/vacías: ${skipped}. Ejecuta: npm run i18n:check`);
