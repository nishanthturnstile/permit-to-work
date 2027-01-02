import { createHmac, timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
import type { FastifyRequest } from "fastify";
import { Type, type Static } from "typebox";
import type { PermitAccess } from "./daily-permit-access.js";
import { uuidSchema } from "./license.js";
import { Problem } from "./problems.js";

export const offlineDeviceCookie = "__Host-ptw-managed-drafts";

export const draftCheckpointSchema = Type.Object({ requesterId: uuidSchema, storageScope: uuidSchema }, {
  additionalProperties: false,
});

export function requireDraftCheckpoint(access: PermitAccess, checkpoint: Static<typeof draftCheckpointSchema>) {
  if (checkpoint.requesterId !== access.member.id || checkpoint.storageScope !== access.managedDraftScope)
    throw new Problem(403, "DRAFT_DEVICE_SCOPE", "Verify your account and managed device before syncing this draft.");
}

export function offlineDeviceKey() {
  const path = process.env.PTW_OFFLINE_DEVICE_KEY_FILE;
  if (!path) return;
  const key = readFileSync(path, "utf8").trim();
  if (key.length < 32 || key.length > 256) throw new Error("Invalid managed-device enrollment key");
  return key;
}

export function matchesSecret(actual: string, expected: string) {
  const input = Buffer.from(actual);
  const required = Buffer.from(expected);
  return input.length === required.length && timingSafeEqual(input, required);
}

export function offlineDeviceProof(secret: string, key: string, installationId: string) {
  return createHmac("sha256", secret).update(JSON.stringify([offlineDeviceCookie, installationId, key])).digest("base64url");
}

export function hasOfflineDevice(request: FastifyRequest, proof: string) {
  return request.headers.cookie?.split(";").some((part) => {
    const [name, value] = part.trim().split("=", 2);
    return name === offlineDeviceCookie && !!value && matchesSecret(value, proof);
  }) ?? false;
}
