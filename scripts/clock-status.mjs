import { spawnSync } from "node:child_process";
import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

const file = process.argv[2];
if (!file) throw new Error("Supply the path to the plant clock status file");
const result = spawnSync("chronyc", ["-n", "tracking"], { encoding: "utf8", env: { ...process.env, LC_ALL: "C" } });
const tracking = result.stdout ?? "";
const offset = Number(tracking.match(/^System time\s*:\s*([\d.e+-]+)/m)?.[1]);
const dispersion = Number(tracking.match(/^Root dispersion\s*:\s*([\d.e+-]+)/m)?.[1]);
const reference = Date.parse((tracking.match(/^Ref time \(UTC\)\s*:\s*(.+)$/m)?.[1] ?? "") + " UTC");
const now = new Date();
const age = now.getTime() - reference;
const trusted = result.status === 0 && /^Leap status\s*:\s*Normal\s*$/m.test(tracking) &&
  Math.abs(offset) <= 1 && dispersion >= 0 && dispersion <= 1 && age >= -5000 && age <= 7200000;
const destination = resolve(file);
mkdirSync(dirname(destination), { recursive: true, mode: 0o700 });
const temporary = `${destination}.${process.pid}.tmp`;
writeFileSync(temporary, JSON.stringify({ observedAt: now.toISOString(), trusted }), { mode: 0o644, flag: "wx" });
renameSync(temporary, destination);
if (!trusted) process.exitCode = 1;
