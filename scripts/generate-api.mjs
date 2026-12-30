import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createApp } from "../apps/api/dist/app.js";

const root = fileURLToPath(new URL("../packages/api-client", import.meta.url));
const generated = join(root, "src/generated");
const temporary = await mkdtemp(join(tmpdir(), "ptw-contract-"));

function run(args, env) {
  const result = spawnSync("pnpm", ["--dir", root, "exec", ...args], {
    stdio: "inherit", env: { ...process.env, ...env },
  });
  if (result.status !== 0) throw result.error ?? new Error("OpenAPI validation or generation failed");
}

try {
  const app = await createApp();
  let raw;
  try {
    await app.ready();
    raw = JSON.stringify(app.swagger(), null, 2) + "\n";
  } finally {
    await app.close();
  }
  const spec = join(temporary, "openapi.json");
  const client = join(temporary, "client.ts");
  await writeFile(spec, raw);
  run(["node", "validate-spec.mjs", spec]);
  run(["orval", "--config", "orval.config.mjs"], { PTW_API_SPEC: spec, PTW_API_CLIENT: client });
  const files = [[spec, join(root, "openapi.json")], [client, join(generated, "client.ts")]];
  await mkdir(generated, { recursive: true });
  if ((await readdir(generated)).some((file) => file !== "client.ts")) {
    throw new Error("Unexpected file under src/generated");
  }
  for (const [source, destination] of files) {
    const expected = await readFile(source);
    if (process.argv.includes("--check")) {
      if (!expected.equals(await readFile(destination))) throw new Error(`Generated file is stale: ${destination}`);
    } else {
      await writeFile(destination, expected);
    }
  }
} finally {
  await rm(temporary, { recursive: true, force: true });
}
