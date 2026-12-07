import { ChildProcess, spawn } from "node:child_process";
import { resolve } from "node:path";
import { env } from "./env";

export type SimOpts = { count: number; speed?: number; tachyFrom?: number; tachyTo?: number; emgFrom?: number; emgTo?: number; boot?: number };

/** Lanza el simulador de la Fase 2 (sim_device.py live). `speed` = registros por segundo reales (0 = sin pausa). */
export function startSim(o: SimOpts): { proc: ChildProcess; done: Promise<void> } {
  const dir = resolve(env("SIM_DIR", "../../biensa-broker/tools"));
  const boot = o.boot ?? Math.floor(Date.now() / 1000);          // boot_id nuevo en cada corrida: si no, la deduplicación descarta los registros
  const args = ["sim_device.py", "--port", "8883", "--tls", "--ca", resolve(env("SIM_CA", "../../biensa-broker/mosquitto/certs/ca.crt")),
    "--user", env("E2E_DEVICE", "BIENSA-0001"), "--cred-file", resolve(env("SIM_CRED", "../../biensa-broker/secrets/credentials.txt")), "--boot", String(boot),
    "--speed", String(o.speed ?? 0)];
  if (o.tachyFrom !== undefined) args.push("--tachy-from", String(o.tachyFrom), "--tachy-to", String(o.tachyTo ?? o.count));
  if (o.emgFrom !== undefined) args.push("--emg-from", String(o.emgFrom), "--emg-to", String(o.emgTo ?? 0));
  args.push("live", "--count", String(o.count));
  const proc = spawn(env("SIM_PY", "python"), args, { cwd: dir, stdio: "ignore" });
  const done = new Promise<void>((res, rej) => {
    proc.on("exit", (code) => (code === 0 ? res() : rej(new Error(`sim_device.py terminó con código ${code}`))));
    proc.on("error", rej);
  });
  return { proc, done };
}
