import { generateKeyPairSync, randomUUID, sign } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const [mode, directory, activationRequest, licenseFile] = process.argv.slice(2);
const kid = "ptw-internal-test";

if (mode === "init" && directory) {
  mkdirSync(directory, { mode: 0o700 });
  const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  writeFileSync(join(directory, "signer.pem"), privateKey.export({ type: "pkcs8", format: "pem" }), { mode: 0o600 });
  writeFileSync(join(directory, "verification-keys.json"), JSON.stringify({
    keys: [{ ...publicKey.export({ format: "jwk" }), kid, alg: "ES256", use: "sig" }],
  }), { mode: 0o644 });
} else if (mode === "issue" && directory && activationRequest && licenseFile) {
  const { version, product, installationId, companyId } = JSON.parse(readFileSync(activationRequest, "utf8"));
  const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
  if (version !== 1 || product !== "permit-to-work" || !uuid.test(installationId) || !uuid.test(companyId)) {
    throw new Error("Invalid Permit to Work activation request");
  }
  const now = Date.now();
  const header = Buffer.from(JSON.stringify({ alg: "ES256", kid })).toString("base64url");
  const payload = Buffer.from(JSON.stringify({
    version, product, installationId, companyId, licenseId: randomUUID(), sequence: 1,
    startsAt: new Date(now - 60_000).toISOString(), endsAt: new Date(now + 90 * 86_400_000).toISOString(),
  })).toString("base64url");
  const input = `${header}.${payload}`;
  const signature = sign("sha256", Buffer.from(input), {
    key: readFileSync(join(directory, "signer.pem")), dsaEncoding: "ieee-p1363",
  });
  writeFileSync(licenseFile, `${input}.${signature.toString("base64url")}`, { mode: 0o600, flag: "wx" });
} else {
  throw new Error("Use init <private-directory> or issue <private-directory> <activation-request> <license-output>");
}
