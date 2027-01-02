import { and, eq, isNull, lt, or } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import type { TypeBoxTypeProvider } from "@fastify/type-provider-typebox";
import { Type } from "typebox";
import type { AuthorizePermitAccess } from "./daily-permit-access.js";
import { lockInstallation, type Database } from "./db/database.js";
import { pushDevices as devices, pushDeliveries } from "./db/schema.js";
import { uuidSchema } from "./license.js";
import { Problem, problemResponse } from "./problems.js";

// Never turn a subscription into an arbitrary outbound request. web-push does not follow redirects.
export function allowedEndpoint(value: string) {
  if (!URL.canParse(value)) return false;
  const url = new URL(value);
  return url.protocol === "https:" && !url.username && !url.password && !url.port && !url.hash &&
    url.href === value && url.pathname.length > 1 && (
      (url.hostname === "fcm.googleapis.com" && /^\/(fcm|wp)\//.test(url.pathname)) ||
      url.hostname === "updates.push.services.mozilla.com" ||
      url.hostname === "web.push.apple.com" ||
      /^[a-z0-9-]+\.notify\.windows\.com$/.test(url.hostname)
    );
}

const endpoint = Type.String({ minLength: 1, maxLength: 2048 });
const keys = Type.Object({ auth: Type.String({ pattern: "^[a-zA-Z0-9_-]{22}$" }),
  p256dh: Type.String({ pattern: "^[a-zA-Z0-9_-]{87}$" }) }, { additionalProperties: false });
const body = Type.Object({
  action: Type.Union(["enable","disable","test","status","reconcile"].map(a => Type.Literal(a))),
  endpoint: Type.Optional(endpoint), keys: Type.Optional(keys),
  employeeId: Type.Optional(uuidSchema),
}, { additionalProperties: false });

export function registerPhoneAlerts(app: FastifyInstance, db: Database, authorize: AuthorizePermitAccess) {
  app.withTypeProvider<TypeBoxTypeProvider>().post("/api/notifications/device", {
    schema: { operationId: "managePhoneAlerts", body, response: {
      200: Type.Object({ enabled: Type.Boolean() }), 400: problemResponse, 401: problemResponse,
      403: problemResponse, 409: problemResponse, 429: problemResponse, 503: problemResponse,
    } },
  }, request => db.transaction(async tx => {
    const { endpoint, keys, action, employeeId } = request.body;
    if (action !== "status") await lockInstallation(tx);
    const { member, sessionId, now } = await authorize(tx, request);
    if (employeeId && employeeId !== member.id)
      throw new Problem(403, "DEVICE_ACCOUNT_CHANGED", "Your signed-in account changed");
    const bound = and(eq(devices.employeeId, member.id), eq(devices.sessionId, sessionId));
    if (action === "reconcile") {
      const [existing] = endpoint ? await tx.select().from(devices).where(eq(devices.endpoint, endpoint)) : [];
      if (existing?.sessionId === sessionId && existing.employeeId === member.id &&
          existing.keys.auth === keys?.auth && existing.keys.p256dh === keys.p256dh) return { enabled: true };
      await tx.delete(devices).where(bound);
      // The current browser can detach a subscription left behind by an earlier session.
      if (existing && keys && existing.keys.auth === keys.auth && existing.keys.p256dh === keys.p256dh)
        await tx.delete(devices).where(eq(devices.id, existing.id));
      return { enabled: false };
    }
    if (!endpoint) throw new Problem(400, "MISSING_ENDPOINT", "A subscription endpoint is required");
    const owned = and(eq(devices.endpoint, endpoint), bound);
    if (action === "disable") {
      await tx.delete(devices).where(owned);
      return { enabled: false };
    }
    if (action === "status") {
      const [existing] = await tx.select({ id: devices.id }).from(devices).where(owned);
      return { enabled: !!existing };
    }
    if (!process.env.PTW_PUSH_PUBLIC_KEY) throw new Problem(503, "PUSH_OFF", "Phone alerts are unavailable at this installation");
    if (!allowedEndpoint(endpoint)) throw new Problem(400, "UNSUPPORTED_DEVICE", "This browser's push service is unsupported");
    if (action === "enable") {
      if (!keys) throw new Problem(400, "MISSING_KEYS", "Subscription keys are required");
      try {
        await crypto.subtle.importKey("raw", Buffer.from(keys.p256dh, "base64url"), { name: "ECDH", namedCurve: "P-256" }, false, []);
      } catch {
        throw new Problem(400, "INVALID_DEVICE", "Invalid subscription");
      }
      const [existing] = await tx.select().from(devices).where(eq(devices.endpoint, endpoint));
      if (existing) {
        if (existing.keys.auth !== keys.auth || existing.keys.p256dh !== keys.p256dh)
          throw new Problem(409, "DEVICE_KEYS_CHANGED", "Refresh this browser's subscription before enabling alerts");
        if (existing.sessionId === sessionId && existing.employeeId === member.id) return { enabled: true };
        await tx.delete(devices).where(eq(devices.id, existing.id));
      }
      await tx.delete(devices).where(bound);
      await tx.insert(devices).values({ endpoint, keys, employeeId: member.id, sessionId, enabledAt: now });
    } else {
      const [device] = await tx.update(devices).set({ lastTestAt: now }).where(and(owned,
        or(isNull(devices.lastTestAt), lt(devices.lastTestAt, new Date(now.getTime() - 30000))))).returning({ id: devices.id });
      if (!device) throw new Problem(429, "TEST_LIMIT", "Check this device is enabled and wait 30 seconds before testing again");
      await tx.insert(pushDeliveries).values({ deviceId: device.id, nextAttempt: now, readyAt: now });
    }
    return { enabled: true };
  }));
}
