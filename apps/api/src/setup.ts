import { createHash } from "node:crypto";
import { desc, eq, and } from "drizzle-orm";
import type { FastifyInstance, FastifyRequest } from "fastify";
import type { TypeBoxTypeProvider } from "@fastify/type-provider-typebox";
import { fromNodeHeaders } from "better-auth/node";
import { Type, type Static } from "typebox";
import { lockInstallation, type Database, type Reader } from "./db/database.js";
import { audit, companies, installations, licenses, receipts } from "./db/schema.js";
import { hasAdminRole, verifyAdmin, type Actor, type Auth } from "./identity.js";
import { bindingSchema, product, uuidSchema, verifyLicense, type Binding, type Clock, type VerificationKeys } from "./license.js";
import { Problem, problemResponse } from "./problems.js";

export type SetupContext = {
  db: Database;
  auth: Auth;
  clock: Clock;
  keys: VerificationKeys;
};

const stage = Type.Union([
  Type.Literal("bootstrap"), Type.Literal("sign-in"), Type.Literal("enroll"),
  Type.Literal("verify"), Type.Literal("activate"), Type.Literal("company"), Type.Literal("restricted"),
  Type.Literal("unauthorized"),
]);
const licenseStatus = Type.Union([
  Type.Literal("not-installed"), Type.Literal("clock-untrusted"), Type.Literal("future"),
  Type.Literal("expired"), Type.Literal("active"),
]);
const stateSchema = Type.Object({
  stage,
  license: Type.Optional(Type.Object({
    status: licenseStatus,
    startsAt: Type.Optional(Type.String()),
    endsAt: Type.Optional(Type.String()),
  })),
});
const settingsSchema = Type.Object({ displayName: Type.String({ minLength: 1, maxLength: 120 }) });
const failure = {
  400: problemResponse, 401: problemResponse, 403: problemResponse, 404: problemResponse, 409: problemResponse,
  413: problemResponse, 415: problemResponse, 422: problemResponse, 429: problemResponse, 500: problemResponse, 503: problemResponse,
};
type Installed = typeof licenses.$inferSelect;

async function installationFrom(db: Reader) {
  const [record] = await db.select().from(installations);
  return record;
}

async function licenseFrom(db: Reader, installationId: string) {
  const [record] = await db.select().from(licenses).where(eq(licenses.installationId, installationId))
    .orderBy(desc(licenses.sequence)).limit(1);
  return record;
}

function status(license: Installed | undefined, clock: { now: Date; trusted: boolean }): Static<typeof licenseStatus> {
  if (!clock.trusted) return "clock-untrusted";
  if (!license) return "not-installed";
  if (clock.now < license.startsAt) return "future";
  if (clock.now >= license.endsAt) return "expired";
  return "active";
}

async function getSession(auth: Auth, request: FastifyRequest) {
  return auth.api.getSession({ headers: fromNodeHeaders(request.headers) });
}

async function requireActor(auth: Auth, request: FastifyRequest): Promise<Actor> {
  const current = await getSession(auth, request);
  if (!current) throw new Problem(401, "SIGN_IN_REQUIRED", "Sign in to continue");
  return { id: current.user.id, sessionId: current.session.id };
}

async function requireAdministrator(db: Reader, actor: Actor) {
  const installation = await installationFrom(db);
  if (!installation || !await verifyAdmin(db, actor, installation.companyId)) {
    throw new Problem(403, "MFA_OR_ROLE_REQUIRED", "An authorized administrator must verify their authenticator");
  }
  return installation;
}

function bindingOf(installation: typeof installations.$inferSelect): Binding {
  return { version: 1, product, installationId: installation.id, companyId: installation.companyId };
}

async function authorizeSettings(db: Reader, clock: Clock, actor: Actor) {
  const installation = await requireAdministrator(db, actor);
  const current = status(await licenseFrom(db, installation.id), await clock());
  if (current !== "active") {
    throw new Problem(403, "ACTIVE_LICENSE_REQUIRED", "An active license and trusted plant clock are required");
  }
  return installation;
}

export function registerSetup(app: FastifyInstance, context: SetupContext | undefined) {
  // The same routes build the contract without a database or live secrets.
  function runtime(): SetupContext {
    if (!context) throw new Error("No setup runtime configured");
    return context;
  }

  const routes = app.withTypeProvider<TypeBoxTypeProvider>();
  routes.get("/api/setup", {
    schema: { operationId: "readSetup", response: { 200: stateSchema, ...failure } },
  }, async (request): Promise<Static<typeof stateSchema>> => {
    const { db, auth, clock } = runtime();
    const installation = await installationFrom(db);
    if (!installation) return { stage: "bootstrap" };
    const current = await getSession(auth, request);
    if (!current) return { stage: "sign-in" };
    if (!await hasAdminRole(db, current.user.id, installation.companyId)) return { stage: "unauthorized" };
    if (!current.user.twoFactorEnabled) return { stage: "enroll" };
    if (!await verifyAdmin(db, { id: current.user.id, sessionId: current.session.id }, installation.companyId)) {
      return { stage: "verify" };
    }
    const term = await licenseFrom(db, installation.id);
    const currentStatus = status(term, await clock());
    const license = term
      ? { status: currentStatus, startsAt: term.startsAt.toISOString(), endsAt: term.endsAt.toISOString() }
      : { status: currentStatus };
    return {
      stage: currentStatus === "active" ? "company" : currentStatus === "not-installed" ? "activate" : "restricted",
      license,
    };
  });

  routes.get("/api/setup/activation-request", {
    schema: { operationId: "downloadActivationRequest", response: { 200: bindingSchema, ...failure } },
  }, async (request) => {
    const { db, auth } = runtime();
    return bindingOf(await requireAdministrator(db, await requireActor(auth, request)));
  });

  routes.post("/api/setup/activation", {
    bodyLimit: 17000,
    schema: {
      operationId: "importLicense",
      body: Type.Object({ signed: Type.String({ minLength: 1, maxLength: 16000 }) }),
      response: { 200: Type.Object({ result: Type.Union([Type.Literal("applied"), Type.Literal("unchanged")]) }), ...failure },
    },
  }, async (request) => {
    const { db, auth, clock, keys } = runtime();
    const actor = await requireActor(auth, request);
    return db.transaction(async (tx) => {
      await lockInstallation(tx);
      const installation = await requireAdministrator(tx, actor);
      const proposed = await verifyLicense(request.body.signed, keys, bindingOf(installation));
      const existing = await licenseFrom(tx, installation.id);
      if (existing?.signed === request.body.signed) return { result: "unchanged" as const };
      if (existing) {
        throw new Problem(409, "LICENSE_ALREADY_INSTALLED", "The installed license was not replaced; renewal is not available in this release");
      }
      const reading = await clock();
      if (!reading.trusted) throw new Problem(422, "CLOCK_UNTRUSTED", "Ask plant IT to check the server clock");
      if (reading.now < proposed.startsAt) throw new Problem(422, "LICENSE_NOT_STARTED", "The license is not yet valid");
      if (reading.now >= proposed.endsAt) throw new Problem(422, "LICENSE_EXPIRED", "The license has expired");
      await tx.insert(licenses).values({ ...proposed, installationId: installation.id, signed: request.body.signed });
      await tx.insert(audit).values({
        event: "license.imported", actor: actor.id, target: installation.id, detail: { licenseId: proposed.licenseId },
      });
      return { result: "applied" as const };
    });
  });

  routes.get("/api/company-settings", {
    schema: { operationId: "readCompanySettings", response: { 200: settingsSchema, ...failure } },
  }, async (request) => {
    const { db, auth, clock } = runtime();
    const installation = await authorizeSettings(db, clock, await requireActor(auth, request));
    const [company] = await db.select({ displayName: companies.displayName })
      .from(companies).where(eq(companies.id, installation.companyId));
    if (!company) throw new Problem(503, "SETTINGS_UNAVAILABLE", "Company settings are unavailable");
    return company;
  });

  routes.put("/api/company-settings", {
    schema: {
      operationId: "saveCompanySettings",
      body: Type.Object({ displayName: settingsSchema.properties.displayName, operationId: uuidSchema }),
      response: { 200: settingsSchema, ...failure },
    },
  }, async (request) => {
    const { db, auth, clock } = runtime();
    const actor = await requireActor(auth, request);
    const { operationId } = request.body;
    const displayName = request.body.displayName.trim();
    if (!displayName) throw new Problem(400, "DISPLAY_NAME_REQUIRED", "Enter a company display name");
    const result = { displayName };
    const digest = createHash("sha256").update(JSON.stringify(result)).digest("hex");
    return db.transaction(async (tx) => {
      await lockInstallation(tx);
      const installation = await authorizeSettings(tx, clock, actor);
      const [previous] = await tx.select().from(receipts).where(and(
        eq(receipts.installationId, installation.id), eq(receipts.actorId, actor.id), eq(receipts.operationId, operationId),
      ));
      if (previous) {
        if (previous.digest !== digest) throw new Problem(409, "OPERATION_CONFLICT", "This operation was used for different settings");
        return previous.result;
      }
      const [saved] = await tx.update(companies).set(result)
        .where(eq(companies.id, installation.companyId)).returning({ displayName: companies.displayName });
      if (!saved) throw new Problem(503, "SETTINGS_UNAVAILABLE", "Company settings are unavailable");
      await tx.insert(receipts).values({ installationId: installation.id, actorId: actor.id, operationId, digest, result: saved });
      await tx.insert(audit).values({ event: "company.renamed", actor: actor.id, target: installation.companyId, detail: { operationId } });
      return saved;
    });
  });

  routes.get("/api/company-settings/operations/:operationId", {
    schema: {
      operationId: "readSettingsOperation",
      params: Type.Object({ operationId: uuidSchema }),
      response: { 200: settingsSchema, ...failure },
    },
  }, async (request) => {
    const { db, auth, clock } = runtime();
    const actor = await requireActor(auth, request);
    const installation = await authorizeSettings(db, clock, actor);
    const [receipt] = await db.select({ result: receipts.result }).from(receipts).where(and(
      eq(receipts.installationId, installation.id), eq(receipts.actorId, actor.id), eq(receipts.operationId, request.params.operationId),
    ));
    if (!receipt) throw new Problem(404, "OPERATION_NOT_FOUND", "No saved result for this operation");
    return receipt.result;
  });
}
