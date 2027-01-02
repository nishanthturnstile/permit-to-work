import { createECDH, randomBytes } from "node:crypto";
import { execFileSync, spawn } from "node:child_process";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { createServer, isIPv4 } from "node:net";
import { join, resolve } from "node:path";

await mkdir(".local", { recursive: true, mode: 0o700 });
const workspace = await mkdtemp(resolve(".local/ac-001-"));
const directory = join(workspace, "fixture");
const networkOverride = join(workspace, "networks.json");
const deviceKeyFile = join(directory, "offline-device-key");
const clockWriter = `
const fs = require("node:fs");
function publish() {
  const trusted = !fs.existsSync("/clock/untrusted");
  fs.writeFileSync("/clock/status.next", JSON.stringify({ observedAt: new Date().toISOString(), trusted }));
  fs.renameSync("/clock/status.next", "/clock/status.json");
}
publish();
setInterval(publish, 1000);
`;

function ipv4Number(ip) {
  return ip.split(".").reduce((total, octet) => total * 256 + Number(octet), 0);
}

function networkRange(cidr) {
  if (typeof cidr !== "string") return;
  const [ip, prefix] = cidr.split("/");
  const length = Number(prefix);
  if (!isIPv4(ip) || !Number.isInteger(length) || length < 0 || length > 32) return;
  const size = 2 ** (32 - length);
  const first = Math.floor(ipv4Number(ip) / size) * size;
  return [first, first + size - 1];
}

const networks = execFileSync("docker", ["network", "ls", "--quiet"], { encoding: "utf8" }).trim().split(/\s+/).filter(Boolean);
const occupied = networks.length
  ? JSON.parse(execFileSync("docker", ["network", "inspect", ...networks], { encoding: "utf8" }))
    .flatMap(({ IPAM }) => IPAM.Config ?? []).map(({ Subnet }) => networkRange(Subnet)).filter(Boolean)
  : [];
const subnets = [];
for (let third = 128; third < 256 && subnets.length < 2; third++) {
  const subnet = `10.255.${third}.0/28`;
  const [first, last] = networkRange(subnet);
  if (!occupied.some(([low, high]) => low <= last && first <= high)) subnets.push(subnet);
}
if (subnets.length !== 2) throw new Error("No unused IPv4 subnets were found for the disposable installation");
// Only the public test key is installed. No external delivery process runs in acceptance.
const testKey = createECDH("prime256v1").generateKeys().toString("base64url");
await writeFile(networkOverride, JSON.stringify({
  services: {
    api: {
      environment: {
        PTW_PUSH_PUBLIC_KEY: testKey,
        PTW_INTERNAL_RETAIN_PROVIDER_ADMIN: process.env.PTW_INTERNAL_RETAIN_PROVIDER_ADMIN ?? "false",
      },
      volumes: ["fixture-clock:/run/ptw/clock:ro"],
      depends_on: { "fixture-clock": { condition: "service_healthy" } },
    },
    "fixture-clock": {
      image: "${PTW_APP_IMAGE}",
      entrypoint: ["node", "-e", clockWriter],
      command: [],
      volumes: ["fixture-clock:/clock"],
      networks: ["backend"],
      healthcheck: {
        test: ["CMD", "node", "-e", "require('node:fs').accessSync('/clock/status.json')"],
        interval: "1s",
        timeout: "3s",
        retries: 10,
      },
    },
  },
  volumes: {
    "fixture-clock": { driver_opts: { type: "tmpfs", device: "tmpfs", o: "size=1048576,mode=1777" } },
  },
  networks: {
    backend: { ipam: { config: [{ subnet: subnets[0] }] } },
    frontend: { ipam: { config: [{ subnet: subnets[1] }] } },
  },
}));

const socket = createServer();
await new Promise((resolve) => socket.listen(0, "127.0.0.1", resolve));
const bound = socket.address();
await new Promise((resolve) => socket.close(resolve));
if (!bound || typeof bound === "string") throw new Error("Could not allocate an acceptance port");

const env = {
  ...process.env,
  PTW_LOCAL_DIR: directory,
  PTW_PORT: String(bound.port),
  PTW_ORIGIN: `https://localhost:${bound.port}`,
  PTW_BIND: "127.0.0.1",
  PTW_HOST: "localhost",
  PTW_DAILY_APPROVALS_ENABLED: "true",
  PTW_TEST_PUSH: "true",
  PTW_TEST_OFFLINE_DEVICE_KEY_FILE: deviceKeyFile,
  PTW_APP_IMAGE: "permit-to-work:t001-acceptance",
  COMPOSE_FILE: [
    "deploy/compose/compose.yaml", "deploy/compose/offline-drafts.yaml", networkOverride,
  ].join(process.platform === "win32" ? ";" : ":"),
  COMPOSE_PROJECT_NAME: `ptw-ac001-${bound.port}`,
  NODE_EXTRA_CA_CERTS: join(directory, "tls/ca.crt"),
};
delete env.PTW_MFA_REQUIRED;

function run(command, args, customEnv = env) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: "inherit", env: customEnv });
    child.on("error", reject);
    child.on("close", (code) => code === 0 ? resolve() : reject(new Error(`${command} ${args[0]} exited ${code}`)));
  });
}

await run(process.execPath, ["--test", "tests/permit-push.test.mjs"], process.env);
await run(process.execPath, ["scripts/synthetic-installation.mjs", directory], process.env);
await writeFile(deviceKeyFile, randomBytes(32).toString("hex") + "\n", { mode: 0o644, flag: "wx" });

try {
  if (!process.argv.includes("--reuse-image")) await run("docker", ["compose", "build", "api"]);
  await run("docker", ["compose", "up", "-d", "--wait", "--wait-timeout", "75"]);
  await run("curl", ["--fail", "--silent", "--show-error", "--cacert", env.NODE_EXTRA_CA_CERTS, `${env.PTW_ORIGIN}/api/health/ready`]);
  console.log();
  await run("pnpm", ["exec", "playwright", "test"]);
} catch (error) {
  await run("docker", ["compose", "logs", "--tail", "25"]).catch(() => {});
  throw error;
} finally {
  await run("docker", ["compose", "down", "--volumes"]).catch(() => {});
}
