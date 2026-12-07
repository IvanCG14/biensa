import test from "node:test";
import assert from "node:assert/strict";
import { validateCedula } from "../src/lib/cedula.ts";

function make(prefix9: string): string {
  let t = 0;
  for (let i = 0; i < 9; i++) { let d = Number(prefix9[i]) * (i % 2 === 0 ? 2 : 1); if (d > 9) d -= 9; t += d; }
  return prefix9 + String((10 - (t % 10)) % 10);
}
test("válidas", () => { for (const p of ["090123456", "170000001", "010203040", "300000001"]) assert.equal(validateCedula(make(p)), true, p); });
test("dígito verificador incorrecto", () => { const g = make("090123456"); assert.equal(validateCedula(g.slice(0, 9) + String((Number(g[9]) + 1) % 10)), false); });
test("provincia, tercer dígito y formato", () => {
  for (const c of [make("990123456"), "0962345678", "0912345", "abcdefghij", "09123456789", ""]) assert.equal(validateCedula(c), false, c);
});
