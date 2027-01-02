import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { fromNodeHeaders } from "better-auth/node";
import { twoFactor } from "better-auth/plugins";
import { and, eq, exists, gt, isNotNull } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { mfaRequired, retainInternalProviderAccess } from "./config.js";
import type { Database, Reader, Transaction } from "./db/database.js";
import { administrators, assurance, companyHandoffs, companyUsers, session, user } from "./db/schema.js";
import * as schema from "./db/schema.js";
import { Problem, requireOrigin } from "./problems.js";

type AuthSettings = { origin: string; authSecret: string };

function shared(settings: AuthSettings) {
  return {
    appName: "Permit to Work",
    baseURL: settings.origin,
    secret: settings.authSecret,
    trustedOrigins: [settings.origin],
  };
}

const credentialOptions = { enabled: true, minPasswordLength: 15, maxPasswordLength: 128 };

export function createAuth(db: Database, settings: AuthSettings) {
  const requireMfa = mfaRequired();
  return betterAuth({
    ...shared(settings),
    database: drizzleAdapter(db, { provider: "pg", schema, transaction: true }),
    emailAndPassword: { ...credentialOptions, disableSignUp: true },
    advanced: {
      useSecureCookies: true,
      cookiePrefix: "ptw",
      ipAddress: { ipAddressHeaders: ["x-forwarded-for"] },
    },
    session: { cookieCache: { enabled: false }, expiresIn: 28800, updateAge: 28800 },
    rateLimit: {
      enabled: true,
      customRules: {
        "/sign-in/email": { window: 60, max: 10 },
        "/two-factor/enable": { window: 60, max: 5 },
        "/two-factor/verify-totp": { window: 60, max: 10 },
      },
    },
    databaseHooks: {
      session: { create: { before: async record => {
        const [disabled] = await db.select({ id: companyUsers.id }).from(companyUsers)
          .where(and(eq(companyUsers.authUserId, record.userId), isNotNull(companyUsers.disabledAt)));
        if (disabled) return false;
        const [completedHandoff] = await db.select({ companyId: companyHandoffs.companyId }).from(companyHandoffs)
          .where(and(eq(companyHandoffs.providerUserId, record.userId), isNotNull(companyHandoffs.acceptedAt)));
        if (!completedHandoff) return true;
        if (!retainInternalProviderAccess()) return false;
        const [retainedProvider] = await db.select({ userId: administrators.userId }).from(administrators)
          .where(and(eq(administrators.companyId, completedHandoff.companyId),
            eq(administrators.userId, record.userId), eq(administrators.providerSetup, true)));
        return Boolean(retainedProvider);
      } } },
    },
    plugins: requireMfa ? [twoFactor({ issuer: "Permit to Work" })] : [],
  });
}

export function createProvisioner(tx: Transaction, settings: AuthSettings) {
  return betterAuth({
    ...shared(settings),
    database: drizzleAdapter(tx, { provider: "pg", schema, transaction: false }),
    emailAndPassword: { ...credentialOptions, autoSignIn: false },
  });
}

export type Auth = ReturnType<typeof createAuth>;
export type Actor = { id: string; sessionId: string };

export function hasEnrolledAuthenticator(account: object) {
  return "twoFactorEnabled" in account && account.twoFactorEnabled === true;
}

export async function hasAdminRole(db: Reader, userId: string, companyId: string) {
  const [role] = await db.select({ userId: administrators.userId }).from(administrators)
    .where(and(eq(administrators.userId, userId), eq(administrators.companyId, companyId)));
  return Boolean(role);
}

export async function verifyAccessSession(db: Reader, actor: Actor, adminCompanyId?: string) {
  const adminRole = adminCompanyId ? exists(db.select({ userId: administrators.userId })
    .from(administrators).where(and(
      eq(administrators.companyId, adminCompanyId), eq(administrators.userId, actor.id),
    ))) : undefined;
  const mfaAssurance = mfaRequired() ? exists(db.select({ sessionId: assurance.sessionId })
    .from(assurance).innerJoin(user, eq(user.id, session.userId))
    .where(and(eq(assurance.sessionId, session.id), eq(user.twoFactorEnabled, true)))) : undefined;
  const [verified] = await db.select({ id: session.id })
    .from(session)
    .where(and(eq(session.id, actor.sessionId), eq(session.userId, actor.id),
      gt(session.expiresAt, new Date()), adminRole, mfaAssurance));
  return Boolean(verified);
}

export function verifyAdmin(db: Reader, actor: Actor, companyId: string) {
  return verifyAccessSession(db, actor, companyId);
}

export function registerAuth(app: FastifyInstance, db: Database, auth: Auth, origin: string) {
  const authPosts = new Set(["/sign-in/email", "/sign-out"]);
  if (mfaRequired()) {
    authPosts.add("/two-factor/enable");
    authPosts.add("/two-factor/verify-totp");
  }
  app.route({
    url: "/api/auth/*",
    method: ["GET", "POST"],
    schema: { hide: true },
    async handler(request, reply) {
      const path = request.url.split("?", 1)[0]!.slice("/api/auth".length);
      const post = request.method === "POST";
      if (post ? !authPosts.has(path) : path !== "/get-session") {
        throw new Problem(404, "NOT_FOUND", "Not found");
      }
      const headers = fromNodeHeaders(request.headers);
      let body = request.body;
      if (post) {
        requireOrigin(request.headers.origin, origin);
        const input = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
        if (path === "/sign-in/email") {
          body = { email: input.email, password: input.password, rememberMe: false };
        } else if (path === "/two-factor/enable") {
          const current = await auth.api.getSession({ headers });
          if (!current || hasEnrolledAuthenticator(current.user)) {
            throw new Problem(403, "ENROLLMENT_UNAVAILABLE", "Use your enrolled authenticator or contact plant IT");
          }
          body = { password: input.password };
        } else if (path === "/two-factor/verify-totp") {
          body = { code: input.code, trustDevice: false };
        } else {
          body = {};
        }
        headers.set("content-type", "application/json");
        headers.delete("content-length");
      }
      const response = await auth.handler(new Request(`${origin}/api/auth${path}`, {
        method: request.method,
        headers,
        body: post ? JSON.stringify(body) : undefined,
      }));

      const cookies = response.headers.getSetCookie();
      if (path === "/two-factor/verify-totp" && response.ok) {
        // First enrollment returns the old token in JSON after rotating its cookie.
        // Resolve the signed replacement through Better Auth, never the JSON token.
        const cookieName = (await auth.$context).authCookies.sessionToken.name;
        const rotated = cookies.findLast((cookie) => cookie.startsWith(`${cookieName}=`));
        const verifiedHeaders = new Headers(headers);
        if (rotated) verifiedHeaders.set("cookie", rotated.split(";", 1)[0]!);
        const verified = await auth.api.getSession({ headers: verifiedHeaders });
        if (!verified || !hasEnrolledAuthenticator(verified.user)) {
          throw new Problem(403, "MFA_REQUIRED", "Verify your authenticator again");
        }
        await db.insert(assurance).values({ sessionId: verified.session.id }).onConflictDoNothing();
      }
      response.headers.forEach((value, key) => {
        if (key !== "set-cookie" && key !== "cache-control" && key !== "content-length") reply.header(key, value);
      });
      if (cookies.length) reply.header("set-cookie", cookies);
      return reply.code(response.status).send(response.body ? await response.text() : undefined);
    },
  });
}
