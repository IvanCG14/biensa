// Oyente WebSocket de la prueba de carga: se suscribe a N participantes y registra la HORA DE LLEGADA de cada medición.
// Uso: node ws_listener.mjs --ws ws://127.0.0.1:8000/ws --token <JWT> --subjects V01,V02 --out arrivals.jsonl --seconds 300
// Requiere Node >= 22 (WebSocket global). Escribe una línea por medición: {"dev":..,"b":..,"s":..,"t":<epoch s con decimales>}
import { appendFileSync, rmSync, writeFileSync } from "node:fs";

const args = {};
for (let i = 2; i < process.argv.length; i += 2) args[process.argv[i].replace(/^--/, "")] = process.argv[i + 1];
for (const k of ["ws", "token", "subjects", "out", "seconds"]) if (!args[k]) { console.error(`falta --${k}`); process.exit(2); }
const subjects = args.subjects.split(",").filter(Boolean);
writeFileSync(args.out, "");
rmSync(args.out + ".ready", { force: true });
const pending = new Set(subjects);      // cuando el servidor confirma TODAS las suscripciones se crea <out>.ready (el orquestador espera ese archivo)
let ws, stopped = false, n = 0;

function open() {
  ws = new WebSocket(args.ws);
  ws.onopen = () => ws.send(JSON.stringify({ type: "auth", token: args.token }));
  ws.onmessage = (ev) => {
    let d; try { d = JSON.parse(ev.data); } catch { return; }
    if (d.type === "ready") for (const s of subjects) ws.send(JSON.stringify({ type: "subscribe", subject: s }));
    else if (d.type === "subscribed") { pending.delete(d.subject); if (pending.size === 0) writeFileSync(args.out + ".ready", String(Date.now())); }
    else if (d.type === "measurement") { appendFileSync(args.out, JSON.stringify({ dev: d.device, b: d.b, s: d.s, t: Date.now() / 1000 }) + "\n"); n++; }
  };
  ws.onclose = () => { if (!stopped) setTimeout(open, 1000); };      // reconecta con el mismo token mientras siga vigente
  ws.onerror = () => {};
}
open();
const ping = setInterval(() => { if (ws?.readyState === 1) ws.send(JSON.stringify({ type: "ping" })); }, 15000);
setTimeout(() => { stopped = true; clearInterval(ping); ws?.close(); console.log(JSON.stringify({ measurements_seen: n })); process.exit(0); }, Number(args.seconds) * 1000);
