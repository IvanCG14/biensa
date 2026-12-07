import test from "node:test";
import assert from "node:assert/strict";
import { mergePoints, nearest, segments, splitRuns, toPoint, hasMovement, alertFlags, type Point, type RawMeasurement } from "../src/lib/series.ts";

const T0 = Date.parse("2026-11-26T12:00:00Z");
const raw = (i: number, o: Partial<RawMeasurement> = {}): RawMeasurement => ({ b: 1, s: i, ts: new Date(T0 + i * 1000).toISOString(), ts_valid: true,
  hr_ecg_bpm: 72, hr_ppg_bpm: 71.8, rr_ms: 833, rr_cv: 0.028, emg_rms: 6, quality: 100, flags: ["TIME_VALID"], ...o });
const pt = (i: number, o: Partial<RawMeasurement> = {}) => toPoint(raw(i, o)) as Point;

test("toPoint: 0 => sin dato, cv sin RR => null, flags desconocidas se descartan", () => {
  const p = pt(0, { hr_ecg_bpm: null, rr_ms: null, flags: ["LEAD_OFF", "NUEVA_FLAG"] });
  assert.equal(p.hrEcg, null); assert.equal(p.cv, null); assert.deepEqual(p.flags, ["LEAD_OFF"]);
});
test("toPoint: sin (b,s) o fecha inválida => null", () => {
  assert.equal(toPoint({ ...raw(0), b: undefined }), null);
  assert.equal(toPoint({ ...raw(0), ts: "basura" }), null);
});
test("mergePoints deduplica por (b,s) y prefiere lo nuevo", () => {
  const a = [pt(0), pt(1)]; const b = [pt(1, { quality: 50 }), pt(2)];
  const m = mergePoints(a, b);
  assert.equal(m.length, 3); assert.equal(m[1].q, 50);
});
test("mergePoints: otro boot_id con mismo seq NO es duplicado", () => {
  const other = toPoint({ ...raw(1), b: 2 }) as Point;
  assert.equal(mergePoints([pt(1)], [other]).length, 2);
});
test("mergePoints ordena y recorta a la ventana respecto al punto más nuevo", () => {
  const pts = [pt(400), pt(0), pt(200), pt(399)];
  const m = mergePoints([], pts, 300_000);
  assert.deepEqual(m.map((p) => p.s), [200, 399, 400]);          // s=0 queda fuera (>300 s antes del último)
});
test("mergePoints es idempotente (relleno de hueco repetido)", () => {
  const a = [pt(0), pt(1), pt(2)];
  assert.deepEqual(mergePoints(mergePoints([], a), a), mergePoints([], a));
});
test("splitRuns corta la línea en tramos no válidos y en huecos", () => {
  const pts = [pt(0), pt(1), pt(2, { flags: ["LEAD_OFF"] }), pt(3), pt(7), pt(8)];
  const runs = splitRuns(pts, (p) => p.hrEcg);
  assert.deepEqual(runs.map((r) => r.length), [2, 1, 2]);          // [0,1] | [3] | [7,8] (hueco 4 s)
});
test("splitRuns respectInvalid=false conserva la calidad aun con LEAD_OFF", () => {
  const pts = [pt(0), pt(1, { flags: ["LEAD_OFF"], quality: 10 }), pt(2)];
  assert.equal(splitRuns(pts, (p) => p.q, { respectInvalid: false }).length, 1);
});
test("segments: agrupa tramos no válidos y movimiento contiguos", () => {
  const pts = [pt(0), pt(1, { flags: ["LEAD_OFF"] }), pt(2, { flags: ["ADC_GAP"] }), pt(3, { flags: ["ARTIFACT_EMG"] }), pt(4)];
  const s = segments(pts);
  assert.deepEqual(s.map((x) => x.kind), ["invalid", "movement"]);
  assert.equal(s[0].end - s[0].start, 2000);
});
test("sin falsas alertas de FC: en tramo no válido no hay alertFlags aunque vengan marcadas", () => {
  assert.deepEqual(alertFlags(pt(0, { flags: ["LEAD_OFF", "HR_HIGH"] })), []);
  assert.deepEqual(alertFlags(pt(0, { flags: ["HR_HIGH"] })), ["HR_HIGH"]);
});
test("movimiento no invalida; invalidez tiene prioridad", () => {
  assert.equal(hasMovement(pt(0, { flags: ["ARTIFACT_EMG"] })), true);
  assert.equal(hasMovement(pt(0, { flags: ["ARTIFACT_EMG", "LEAD_OFF"] })), false);
});
test("nearest", () => { const pts = [pt(0), pt(5), pt(10)]; assert.equal(nearest(pts, T0 + 6200)?.s, 5); assert.equal(nearest([], 0), null); });
