import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const migrationFolder = fileURLToPath(new URL("../migrations", import.meta.url));

export function required(name: string) {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is required`);
  return value;
}

function secret(name: string) {
  return readFileSync(required(name), "utf8").trimEnd();
}

export function databaseConfig() {
  return {
    host: required("PGHOST"),
    database: required("PGDATABASE"),
    user: required("PGUSER"),
    password: secret("PGPASSWORD_FILE"),
    port: Number(process.env.PGPORT ?? 5432),
    connectionTimeoutMillis: 2000,
    statement_timeout: 5000,
    max: 10,
  };
}

export function authConfig() {
  const origin = required("PTW_ORIGIN");
  if (new URL(origin).origin !== origin || !origin.startsWith("https://")) {
    throw new Error("PTW_ORIGIN must be an HTTPS origin without a trailing slash");
  }
  const authSecret = secret("PTW_AUTH_SECRET_FILE");
  if (authSecret.length < 32) throw new Error("Auth secret must have at least 32 characters");
  return { origin, authSecret };
}

export function mfaRequired() {
  const value = process.env.PTW_MFA_REQUIRED ?? "false";
  if (value !== "true" && value !== "false") {
    throw new Error("PTW_MFA_REQUIRED must be true or false");
  }
  return value === "true";
}

export function serverConfig() {
  return {
    ...authConfig(),
    port: Number(process.env.PORT ?? 3000),
    keyFile: required("PTW_VERIFICATION_KEYS_FILE"),
    timeStatusFile: required("PTW_CLOCK_STATUS_FILE"),
    webRoot: resolve(process.env.PTW_WEB_ROOT ?? "../../web/dist"),
  };
}

export function retainInternalProviderAccess() {
  return process.env.PTW_INTERNAL_RETAIN_PROVIDER_ADMIN === "true";
}

export { migrationFolder };
