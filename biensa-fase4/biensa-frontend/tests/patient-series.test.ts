import test from "node:test";
import assert from "node:assert/strict";
import { fmtDay, liveState, mergeP, toPPoint, trend, type PPoint, type PRaw } from "../src/lib/patient-series.ts";

const T0 = Date.parse("2026-11-28T12:00:00Z");
const raw = (i: number, o: Partial<PRaw> = {}): PRaw => ({ b: 1, s: i, ts: new Date(T0 + i * 1000).toISOString(), hr_ecg_bpm: 72, quality: 100, flags: [], ...o });
const pp = (i: number, o: Partial<PRaw> = {}) => toPPoint(raw(i, o)) as PPoint;

test("sensor mal colocado o calibrando => sin FC (no se muestra un número dudoso)", () => {
  assert.equal(pp(0, { flags: ["LEAD_OFF"] }).hr, null); assert.equal(pp(0, { flags: ["LEAD_OFF"] }).adjust, true);
  assert.equal(pp(0, { flags: ["WARMUP"] }).hr, null); assert.equal(pp(0, { flags: ["WARMUP"] }).warmup, true);
  assert.equal(pp(0).hr, 72);
});
test("sin (b,s) => descartado", () => assert.equal(toPPoint({ ...raw(0), s: undefined }), null));
test("mergeP: dedup por (b,s), orden y ventana", () => {
  const m = mergeP([pp(0), pp(1)], [pp(1, { hr_ecg_bpm: 80 }), pp(2)]);
  assert.equal(m.length, 3); assert.equal(m[1].hr, 80);
  assert.deepEqual(mergeP([], [pp(400), pp(0), pp(250)], 300_000).map((p) => p.s), [250, 400]);
});
test("trend: promedia por cubos y omite tramos sin lectura", () => {
  const pts = [pp(0, { hr_ecg_bpm: 70 }), pp(1, { hr_ecg_bpm: 74 }), pp(2, { flags: ["LEAD_OFF"] }), pp(10, { hr_ecg_bpm: 80 })];
  const t = trend(pts);
  assert.equal(t.length, 2); assert.equal(t[0].hr, 72); assert.equal(t[1].hr, 80);
  assert.deepEqual(trend([pp(0, { flags: ["WARMUP"] })]), []);
});
test("liveState cubre cada caso", () => {
  const ok = pp(0);
  assert.equal(liveState(false, null, null, false), "none");
  assert.equal(liveState(true, "offline", ok, true), "offline");
  assert.equal(liveState(true, null, ok, true), "offline");
  assert.equal(liveState(true, "online", null, false), "waiting");
  assert.equal(liveState(true, "online", ok, false), "waiting");            // dato viejo => "esperando", no muestra un número vencido
  assert.equal(liveState(true, "online", pp(0, { flags: ["LEAD_OFF"] }), true), "adjust");
  assert.equal(liveState(true, "online", pp(0, { flags: ["WARMUP"] }), true), "warmup");
  assert.equal(liveState(true, "online", ok, true), "ok");
});
test("fmtDay no desplaza el día", () => assert.match(fmtDay("2026-11-28"), /28/));
