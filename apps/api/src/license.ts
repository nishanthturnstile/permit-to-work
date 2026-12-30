import { readFile } from "node:fs/promises";
import { compactVerify, importJWK, type JWK } from "jose";
import { Type, type Static } from "typebox";
import { Value } from "typebox/value";
import { Problem } from "./problems.js";

export const product = "permit-to-work";
const uuid = "^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$";
export const uuidSchema = Type.String({ pattern: uuid });

export const bindingSchema = Type.Object({
  version: Type.Literal(1),
  product: Type.Literal(product),
  installationId: uuidSchema,
  companyId: uuidSchema,
}, { additionalProperties: false });

const utc = Type.String({ pattern: "^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}(\\.\\d{3})?Z$" });
const payloadSchema = Type.Object({
  ...bindingSchema.properties,
  licenseId: uuidSchema,
  sequence: Type.Integer({ minimum: 1, maximum: 2147483647 }),
  startsAt: utc,
  endsAt: utc,
}, { additionalProperties: false });

export type Binding = Static<typeof bindingSchema>;

export async function loadVerificationKeys(file: string) {
  const raw: unknown = JSON.parse(await readFile(file, "utf8"));
  if (!raw || typeof raw !== "object" || !("keys" in raw) || !Array.isArray(raw.keys) || !raw.keys.length) {
    throw new Error("A non-empty public verification key set is required");
  }
  const keys = new Map<string, Awaited<ReturnType<typeof importJWK>>>();
  for (const candidate of raw.keys as JWK[]) {
    if (!candidate || candidate.kty !== "EC" || candidate.crv !== "P-256" || candidate.d !== undefined ||
        typeof candidate.kid !== "string" || !candidate.kid || keys.has(candidate.kid) ||
        (candidate.alg !== undefined && candidate.alg !== "ES256") ||
        (candidate.use !== undefined && candidate.use !== "sig")) {
      throw new Error("Invalid public verification key set");
    }
    keys.set(candidate.kid, await importJWK(candidate, "ES256"));
  }
  return keys;
}

export type VerificationKeys = Awaited<ReturnType<typeof loadVerificationKeys>>;

export async function verifyLicense(signed: string, keys: VerificationKeys, binding: Binding) {
  let raw: unknown;
  try {
    const result = await compactVerify(signed, (header) => {
      const key = header.kid && keys.get(header.kid);
      if (!key) throw new Error("Unknown key");
      return key;
    }, { algorithms: ["ES256"] });
    raw = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(result.payload));
  } catch {
    throw new Problem(422, "INVALID_LICENSE_SIGNATURE", "The license file could not be verified");
  }
  if (!Value.Check(payloadSchema, raw)) {
    throw new Problem(422, "INVALID_LICENSE", "The license file has an unsupported format");
  }
  if (raw.installationId !== binding.installationId || raw.companyId !== binding.companyId) {
    throw new Problem(422, "LICENSE_BINDING_MISMATCH", "The license is for a different installation or company");
  }
  const startsAt = new Date(raw.startsAt);
  const endsAt = new Date(raw.endsAt);
  for (const [instant, source] of [[startsAt, raw.startsAt], [endsAt, raw.endsAt]] as const) {
    if (!Number.isFinite(instant.getTime()) ||
        instant.toISOString() !== (source.includes(".") ? source : source.replace("Z", ".000Z"))) {
      throw new Problem(422, "INVALID_LICENSE_TERM", "The license dates are invalid");
    }
  }
  if (startsAt >= endsAt) throw new Problem(422, "INVALID_LICENSE_TERM", "The license dates are invalid");
  return { licenseId: raw.licenseId, sequence: raw.sequence, startsAt, endsAt };
}

export function plantClock(statusFile: string) {
  return async () => {
    const now = new Date();
    let trusted = false;
    try {
      const status = JSON.parse(await readFile(statusFile, "utf8")) as { observedAt?: string; trusted?: boolean };
      const age = now.getTime() - Date.parse(status.observedAt ?? "");
      trusted = status.trusted === true && age >= -5000 && age <= 120000;
    } catch {
      // A missing or unreadable signal is not trusted.
    }
    return { now, trusted };
  };
}

export type Clock = ReturnType<typeof plantClock>;
