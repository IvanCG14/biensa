// Lógica PURA del monitor (sin React ni DOM): unión sin duplicados, ventana móvil, tramos no válidos y cortes de línea.
export type Flag = "ARTIFACT_EMG" | "LEAD_OFF" | "WARMUP" | "ADC_GAP" | "HR_HIGH" | "HR_LOW" | "IRREGULAR" | "PPG_MISMATCH" | "STORED_OFFLINE" | "TIME_VALID";
const FLAGS: ReadonlySet<string> = new Set(["ARTIFACT_EMG", "LEAD_OFF", "WARMUP", "ADC_GAP", "HR_HIGH", "HR_LOW", "IRREGULAR", "PPG_MISMATCH", "STORED_OFFLINE", "TIME_VALID"]);
export const isFlag = (s: string): s is Flag => FLAGS.has(s);

/** Ventana del búfer. El protocolo v1 entrega 1 registro/s: 5 min = 300 puntos (unos KB), útil para ver tendencia. */
export const WINDOW_S = 300;
/** Tramos en los que el ECG no es fiable: no se dibuja ni se muestra FC (sin falsas alarmas). */
export const INVALID: ReadonlySet<Flag> = new Set<Flag>(["LEAD_OFF", "ADC_GAP", "WARMUP"]);
export const ALERT_FLAGS: ReadonlySet<Flag> = new Set<Flag>(["HR_HIGH", "HR_LOW", "IRREGULAR"]);   // los marca el firmware; el front NO inventa umbrales

export type RawMeasurement = { b?: number; s?: number; ts: string; ts_valid: boolean; hr_ecg_bpm: number | null; hr_ppg_bpm: number | null;
  rr_ms: number | null; rr_cv: number; emg_rms: number; quality: number; flags: string[] };
export type Point = { b: number; s: number; t: number; tsValid: boolean; hrEcg: number | null; hrPpg: number | null; rr: number | null;
  cv: number | null; emg: number; q: number; flags: Flag[] };

export function toPoint(m: RawMeasurement): Point | null {
  const t = Date.parse(m.ts);
  if (!Number.isFinite(t) || !Number.isInteger(m.b) || !Number.isInteger(m.s)) return null;     // sin (b,s) no se puede deduplicar
  const rr = m.rr_ms || null;
  return { b: m.b as number, s: m.s as number, t, tsValid: m.ts_valid, hrEcg: m.hr_ecg_bpm || null, hrPpg: m.hr_ppg_bpm || null, rr,
    cv: rr ? m.rr_cv : null, emg: m.emg_rms, q: m.quality, flags: m.flags.filter(isFlag) };
}

export const isInvalid = (p: Point): boolean => p.flags.some((f) => INVALID.has(f));
export const hasMovement = (p: Point): boolean => !isInvalid(p) && p.flags.includes("ARTIFACT_EMG");
export const alertFlags = (p: Point): Flag[] => (isInvalid(p) ? [] : p.flags.filter((f) => ALERT_FLAGS.has(f)));

/** Une sin duplicados por (b,s), ordena por tiempo y conserva solo la ventana más reciente (relativa al punto más nuevo). */
export function mergePoints(cur: Point[], incoming: Point[], windowMs = WINDOW_S * 1000): Point[] {
  const m = new Map<string, Point>();
  for (const p of cur) m.set(`${p.b}:${p.s}`, p);
  for (const p of incoming) m.set(`${p.b}:${p.s}`, p);
  const all = [...m.values()].sort((a, b) => a.t - b.t || a.b - b.b || a.s - b.s);
  if (all.length === 0) return all;
  const min = all[all.length - 1].t - windowMs;
  return all.filter((p) => p.t >= min);
}

export type Segment = { kind: "invalid" | "movement"; start: number; end: number };
/** Tramos contiguos a sombrear: no válido (electrodos sueltos / pérdida de señal / estabilizando) y movimiento. */
export function segments(points: Point[], stepMs = 1000): Segment[] {
  const out: Segment[] = [];
  let cur: Segment | null = null;
  for (const p of points) {
    const kind = isInvalid(p) ? "invalid" : hasMovement(p) ? "movement" : null;
    if (kind && cur && cur.kind === kind && p.t - cur.end <= 2 * stepMs) { cur.end = p.t + stepMs; continue; }
    if (cur) out.push(cur);
    cur = kind ? { kind, start: p.t, end: p.t + stepMs } : null;
  }
  if (cur) out.push(cur);
  return out;
}

export type Run = Array<[number, number]>;
/** Tramos continuos [t, valor]. La línea se corta ante dato ausente, tramo no válido (si `respectInvalid`) o hueco temporal. */
export function splitRuns(points: Point[], get: (p: Point) => number | null, opts: { respectInvalid?: boolean; maxGapMs?: number } = {}): Run[] {
  const { respectInvalid = true, maxGapMs = 2500 } = opts;
  const runs: Run[] = [];
  let cur: Run | null = null;
  let prevT = -Infinity;
  for (const p of points) {
    const v = respectInvalid && isInvalid(p) ? null : get(p);
    if (v === null || !Number.isFinite(v)) { cur = null; prevT = p.t; continue; }
    if (!cur || p.t - prevT > maxGapMs) { cur = []; runs.push(cur); }
    cur.push([p.t, v]);
    prevT = p.t;
  }
  return runs;
}

export function nearest(points: Point[], t: number): Point | null {
  let best: Point | null = null;
  for (const p of points) if (!best || Math.abs(p.t - t) < Math.abs(best.t - t)) best = p;
  return best;
}
