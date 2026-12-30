import { execFileSync } from "node:child_process";
import { generateKeyPairSync, randomBytes } from "node:crypto";
import { mkdirSync, realpathSync, renameSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const directory = process.argv[2];
if (!directory) throw new Error("Supply an unused directory for disposable test fixtures");
const local = resolve(directory);
mkdirSync(local, { mode: 0o700 });
mkdirSync(join(local, "tls"), { mode: 0o700 });
mkdirSync(join(local, "clock"), { mode: 0o700 });

for (const file of ["db-owner", "db-migrator", "db-runtime", "auth-secret"]) {
  writeFileSync(join(local, file), randomBytes(40).toString("base64url"), { mode: 0o644, flag: "wx" });
}

const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
const publicJwk = { ...publicKey.export({ format: "jwk" }), kid: "synthetic-t001", alg: "ES256", use: "sig" };
writeFileSync(join(local, "verification-keys.json"), JSON.stringify({ keys: [publicJwk] }), { mode: 0o644 });
writeFileSync(join(local, "fixture-signer.pem"), privateKey.export({ type: "pkcs8", format: "pem" }), { mode: 0o600 });

const tls = join(local, "tls");
function openssl(args) {
  execFileSync("openssl", args, { cwd: tls, stdio: ["ignore", "ignore", "pipe"] });
}
openssl(["req", "-new", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:P-256",
  "-x509", "-nodes", "-days", "3", "-subj", "/CN=PTW disposable test CA",
  "-keyout", "../fixture-ca.key", "-out", "ca.crt"]);
openssl(["req", "-new", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:P-256", "-nodes",
  "-subj", "/CN=localhost", "-keyout", "server.key", "-out", "../server.csr"]);
writeFileSync(join(local, "tls-ext.cnf"), "subjectAltName=DNS:localhost,IP:127.0.0.1\nextendedKeyUsage=serverAuth\n");
openssl(["x509", "-req", "-days", "3", "-in", "../server.csr", "-CA", "ca.crt", "-CAkey", "../fixture-ca.key",
  "-CAcreateserial", "-extfile", "../tls-ext.cnf", "-out", "server.crt"]);

const timestamp = join(local, "clock/status.json");
writeFileSync(`${timestamp}.tmp`, JSON.stringify({ observedAt: new Date().toISOString(), trusted: true }));
renameSync(`${timestamp}.tmp`, timestamp);
console.log(realpathSync(local));
