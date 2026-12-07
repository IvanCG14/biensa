/** Cédula ecuatoriana válida y aleatoria (provincia 01-24, 3.er dígito < 6, verificador módulo 10). */
export function makeCedula(): string {
  const p = String(1 + Math.floor(Math.random() * 24)).padStart(2, "0") + Math.floor(Math.random() * 6) + String(Math.floor(Math.random() * 1_000_000)).padStart(6, "0");
  let t = 0;
  for (let i = 0; i < 9; i++) { let d = Number(p[i]) * (i % 2 === 0 ? 2 : 1); if (d > 9) d -= 9; t += d; }
  return p + String((10 - (t % 10)) % 10);
}
