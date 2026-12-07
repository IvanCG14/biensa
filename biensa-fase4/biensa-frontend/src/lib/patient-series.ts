// Lógica PURA de la vista del paciente. Recibe solo lo que el servidor le permite ver (ver app/redact.py): FC ECG, calidad y estado de colocación.
export const P_WINDOW_S = 300;
export type PRaw = { b?: number; s?: number; ts: string; hr_ecg_bpm: number | null; quality: number; flags: string[] };
export type PPoint = { b: number; s: number; t: number; hr: number | null; q: number; adjust: boolean; warmup: boolean };

const ADJUST = new Set(["LEAD_OFF", "ADC_GAP"]);      // sensor mal colocado / pérdida de señal
export function toPPoint(m: PRaw): PPoint | null {
  const t = Date.parse(m.ts);
  if (!Number.isFinite(t) || !Number.isInteger(m.b) || !Number.isInteger(m.s)) return null;
  const adjust = m.flags.some((f) => ADJUST.has(f));
  const warmup = m.flags.includes("WARMUP");
  return { b: m.b as number, s: m.s as number, t, hr: !adjust && !warmup && m.hr_ecg_bpm ? m.hr_ecg_bpm : null, q: m.quality, adjust, warmup };
}

export function mergeP(cur: PPoint[], incoming: PPoint[], windowMs = P_WINDOW_S * 1000): PPoint[] {
  const m = new Map<string, PPoint>();
  for (const p of [...cur, ...incoming]) m.set(`${p.b}:${p.s}`, p);
  const all = [...m.values()].sort((a, b) => a.t - b.t || a.b - b.b || a.s - b.s);
  if (!all.length) return all;
  const min = all[all.length - 1].t - windowMs;
  return all.filter((p) => p.t >= min);
}

/** Tendencia simplificada: promedio por cubos de 10 s (≈30 puntos en 5 min). Los tramos sin lectura válida se omiten (no se inventan datos). */
export function trend(points: PPoint[], bucketMs = 10_000): Array<{ t: number; hr: number }> {
  const buckets = new Map<number, { sum: number; n: number }>();
  for (const p of points) {
    if (p.hr === null) continue;
    const k = Math.floor(p.t / bucketMs) * bucketMs;
    const b = buckets.get(k) ?? { sum: 0, n: 0 };
    b.sum += p.hr; b.n += 1; buckets.set(k, b);
  }
  return [...buckets.entries()].sort((a, b) => a[0] - b[0]).map(([t, b]) => ({ t, hr: b.sum / b.n }));
}

export type LiveState = "none" | "offline" | "waiting" | "adjust" | "warmup" | "ok";
/** Qué mensaje mostrar. `fresh` = llegó un registro hace pocos segundos (medido por la hora de recepción, no por el reloj del equipo). */
export function liveState(assigned: boolean, st: "online" | "offline" | null, last: PPoint | null, fresh: boolean): LiveState {
  if (!assigned) return "none";
  if (st !== "online") return "offline";
  if (!last || !fresh) return "waiting";
  if (last.adjust) return "adjust";
  if (last.warmup) return "warmup";
  return last.hr !== null ? "ok" : "waiting";
}

/** Día 'YYYY-MM-DD' (ya en hora local de la brigada) -> texto, sin desplazar el día por zona horaria. */
export const fmtDay = (day: string, locale = "es-EC") =>
  new Intl.DateTimeFormat(locale, { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }).format(new Date(`${day}T00:00:00Z`));
