/** Cédula ecuatoriana: 10 dígitos, provincia 01-24 o 30, 3.er dígito < 6, verificador módulo 10 (espejo de app/crypto.py). */
export function validateCedula(c: string): boolean {
  if (!/^[0-9]{10}$/.test(c)) return false;
  const prov = Number(c.slice(0, 2));
  if (!((prov >= 1 && prov <= 24) || prov === 30) || Number(c[2]) >= 6) return false;
  let total = 0;
  for (let i = 0; i < 9; i++) {
    let d = Number(c[i]) * (i % 2 === 0 ? 2 : 1);
    if (d > 9) d -= 9;
    total += d;
  }
  return (10 - (total % 10)) % 10 === Number(c[9]);
}
