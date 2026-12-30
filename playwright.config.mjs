import { createHash, X509Certificate } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { defineConfig, devices } from "@playwright/test";

const local = process.env.PTW_LOCAL_DIR;
if (!local) throw new Error("Run scripts/acceptance.mjs to prepare the disposable installation");
const cert = new X509Certificate(readFileSync(join(local, "tls/server.crt")));
const pin = createHash("sha256").update(cert.publicKey.export({ format: "der", type: "spki" })).digest("base64");

export default defineConfig({
  testDir: "./tests/e2e",
  workers: 1,
  retries: 0,
  timeout: 180000,
  reporter: "line",
  use: {
    ...devices["Desktop Chrome"],
    baseURL: process.env.PTW_ORIGIN,
    launchOptions: { args: [`--ignore-certificate-errors-spki-list=${pin}`] },
  },
});
