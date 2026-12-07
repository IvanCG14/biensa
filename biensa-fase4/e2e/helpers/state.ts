import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const FILE = join(__dirname, "..", ".state.json");
export type State = { code: string; username: string; tempPassword: string; password?: string };
export const saveState = (s: State) => writeFileSync(FILE, JSON.stringify(s));
export const loadState = (): State => {
  if (!existsSync(FILE)) throw new Error("No hay .state.json: ejecuta primero tests/02-subject-flow.spec.ts (o todo el conjunto en orden)");
  return JSON.parse(readFileSync(FILE, "utf8")) as State;
};
