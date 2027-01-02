import { registerNotifications } from "./daily-notifications.js";
import { registerDailyApprovals } from "./daily-approvals.js";
import { registerVehicleEntries, vehiclePilotEnabled } from "./vehicle-entry.js";
import type { AuthorizePermitAccess } from "./daily-permit-access.js";
import { registerDailyDrafts } from "./daily-drafts.js";
import { registerPermitReceipts } from "./permit-receipts.js";
import { hasOfflineDevice, matchesSecret, offlineDeviceCookie, offlineDeviceKey, offlineDeviceProof } from "./offline-device.js";
import { createHash } from "node:crypto";
import { desc, eq, and, isNull } from "drizzle-orm";
import type { FastifyInstance, FastifyRequest } from "fastify";
import type { TypeBoxTypeProvider } from "@fastify/type-provider-typebox";
import { fromNodeHeaders } from "better-auth/node";
import { Type, type Static } from "typebox";
import { mfaRequired } from "./config.js";
import { databaseReady, lockInstallation, type Database, type Reader } from "./db/database.js";
import { administrators, audit, companies, companyUsers, organizationUnits, installations, licenses, permitAreaAssignments, permitRoles, receipts } from "./db/schema.js";
import { hasAdminRole, hasEnrolledAuthenticator, verifyAccessSession, verifyAdmin, type Actor, type Auth } from "./identity.js";
import { bindingSchema, product, uuidSchema, verifyLicense, type Binding, type Clock, type VerificationKeys } from "./license.js";
import { permitPermissions, roleExamples } from "./permit-permissions.js";
import { employeeWorkspaceAccess, registerPermitAreaAssignments } from "./permit-area-assignments.js";
import { insertPlantDefault, registerPermitAreas } from "./permit-areas.js";
import { registerContractors } from "./contractors.js";
import { companyHandoff, registerCompanyHandoff } from "./company-handoff.js";
import { registerCompanyUsers } from "./company-users.js";
import { Problem, problemResponse, unavailable } from "./problems.js";

import { registerPermitChanges, type PermitChanges } from "./permit-changes.js";

export type SetupContext = {
  db: Database;
  permitChanges?: PermitChanges;
  auth: Auth;
  clock: Clock;
  keys: VerificationKeys;
  origin: string;
  authSecret: string;
};

const stage = Type.Union([
  Type.Literal("bootstrap"), Type.Literal("sign-in"), Type.Literal("enroll"),
  Type.Literal("verify"), Type.Literal("activate"), Type.Literal("company"), Type.Literal("restricted"),
  Type.Literal("unauthorized"), Type.Literal("member"), Type.Literal("member-restricted"), Type.Literal("handoff"),
]);
const licenseStatus = Type.Union([
  Type.Literal("not-installed"), Type.Literal("clock-untrusted"), Type.Literal("future"),
  Type.Literal("expired"), Type.Literal("active"),
]);
const stateSchema = Type.Object({
  stage,
  account: Type.Optional(Type.Object({ name: Type.String(), email: Type.String() })),
  supportContact: Type.Optional(Type.Object({ name: Type.String(), email: Type.String() })),
  employeeWorkspace: Type.Optional(Type.Object({
    companyName: Type.String(), employeeId: uuidSchema, draftAreaIds: Type.Array(uuidSchema),
    canCreate: Type.Boolean(), canReview: Type.Boolean(),
    vehicleEntry: Type.Optional(Type.Boolean()),
    storageScope: uuidSchema,
    offlineDrafts: Type.Optional(Type.Object({
      installationId: uuidSchema, enrolled: Type.Boolean(), editForMs: Type.Integer(),
    })),
  })),
  permitPause: Type.Optional(Type.Boolean()),
  onboardingComplete: Type.Optional(Type.Literal(true)),
  companyAdminId: Type.Optional(uuidSchema),
  vehicleEntry: Type.Optional(Type.Boolean()),
  providerSetup: Type.Optional(Type.Object({
    administratorName: Type.String(),
    clientName: Type.String(),
    handoffPending: Type.Boolean(),
  })),
  license: Type.Optional(Type.Object({
    status: licenseStatus,
    startsAt: Type.Optional(Type.String()),
    endsAt: Type.Optional(Type.String()),
  })),
});
const detailsFields = {
  legalName: Type.String({ maxLength: 180 }),
  parentCompany: Type.Optional(Type.String({ maxLength: 180 })),
  businessAddress: Type.String({ maxLength: 500 }),
  mainContact: Type.String({ maxLength: 180 }),
};
const settingsSchema = Type.Object({
  displayName: Type.String({ minLength: 1, maxLength: 120 }),
  onboarding: Type.Optional(Type.Object({ ...detailsFields, saved: Type.Boolean() })),
});
const hierarchySchema = Type.Object({
  revision: Type.Integer({ minimum: 0 }),
  levels: Type.Array(Type.Object({
    id: uuidSchema, name: Type.String({ minLength: 1, maxLength: 80 }),
  }), { minItems: 2, maxItems: 10 }),
  plantId: uuidSchema,
});

const zones = new Set(["UTC", ...Intl.supportedValuesOf("timeZone")]);
const unitSchema = Type.Object({
  id: uuidSchema, parentId: Type.Union([uuidSchema, Type.Null()]), levelId: uuidSchema,
  name: Type.String({ minLength: 1, maxLength: 120 }),
  timeZone: Type.Union([Type.String({ maxLength: 100 }), Type.Null()]),
  revision: Type.Integer({ minimum: 0 }),
});

async function readHierarchy(db: Reader, clock: Clock, actor: Actor) {
  const { companyId } = await authorizeSettings(db, clock, actor);
  await requireOnboardingAccess(db, companyId, actor);
  const [company] = await db.select().from(companies).where(eq(companies.id, companyId));
  if (!company?.detailsSavedAt) {
    throw new Problem(409, "DETAILS_REQUIRED", "Save company details first");
  }
  return company;
}
const permissionIds = permitPermissions.flatMap(group => group.permissions.map(permission => permission.id));
const rolePermissions = Type.Array(Type.String({ maxLength: 64 }), {
  minItems: 1, maxItems: permissionIds.length, uniqueItems: true,
});
const permitRoleSchema = Type.Object({
  id: uuidSchema,
  name: Type.String({ minLength: 1, maxLength: 80 }),
  revision: Type.Integer({ minimum: 0 }),
  permissions: rolePermissions,
});
const rolesSchema = Type.Object({
  roles: Type.Array(Type.Object({
    ...permitRoleSchema.properties,
    permissions: Type.Array(Type.String({ maxLength: 64 }), { maxItems: permissionIds.length, uniqueItems: true }),
  })),
  groups: Type.Array(Type.Object({
    name: Type.String(),
    permissions: Type.Array(Type.Object({ id: Type.String(), name: Type.String(), description: Type.String() })),
  })),
  examples: Type.Array(Type.Object({ name: Type.String(), permissions: rolePermissions })),
});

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
    if (mfaRequired()) {
      throw new Problem(403, "MFA_OR_ROLE_REQUIRED", "An authorized administrator must verify their authenticator");
    }
    throw new Problem(403, "ADMIN_REQUIRED", "Sign in as an authorized administrator");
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

async function providerCanSetUp(db: Reader, companyId: string, actor: Actor) {
  const [role] = await db.select({ providerSetup: administrators.providerSetup }).from(administrators)
    .where(and(eq(administrators.companyId, companyId), eq(administrators.userId, actor.id)));
  return role?.providerSetup === true;
}

async function canManageOnboarding(db: Reader, companyId: string, actor: Actor) {
  if (await providerCanSetUp(db, companyId, actor)) return true;
  return (await companyHandoff(db, companyId))?.clientUserId === actor.id;
}

async function requireOnboardingAccess(db: Reader, companyId: string, actor: Actor) {
  if (!await canManageOnboarding(db, companyId, actor)) {
    throw new Problem(403, "PROVIDER_SETUP_REQUIRED", "Ask the software provider to assign a setup administrator");
  }
}

export function registerSetup(app: FastifyInstance, context: SetupContext | undefined) {
  const deviceKey = context && offlineDeviceKey();
  // The same routes build the contract without a database or live secrets.
  function runtime(): SetupContext {
    if (!context) throw new Error("No setup runtime configured");
    return context;
  }

  async function authorizeOnboarding(db: Reader, request: FastifyRequest) {
    const { auth, clock } = runtime();
    const actor = await requireActor(auth, request);
    return { actor, company: await readHierarchy(db, clock, actor) };
  }
  registerCompanyHandoff(app, context, {
    provider: providerCanSetUp,
    review: async (db, request) => {
      const { auth, clock } = runtime();
      const actor = await requireActor(auth, request);
      const { companyId } = await authorizeSettings(db, clock, actor);
      await requireOnboardingAccess(db, companyId, actor);
      const [company] = await db.select().from(companies).where(eq(companies.id, companyId));
      if (!company) throw new Problem(404, "COMPANY_NOT_FOUND", "Company not found");
      return { company, actor };
    },
    member: async (db, request) => {
      const { auth, clock } = runtime();
      const actor = await requireActor(auth, request);
      const installation = await installationFrom(db);
      if (!installation || status(await licenseFrom(db, installation.id), await clock()) !== "active")
        throw new Problem(403, "ACTIVE_LICENSE_REQUIRED", "An active license and trusted plant clock are required");
      if (!await verifyAccessSession(db, actor)) {
        if (mfaRequired()) throw new Problem(403, "MFA_REQUIRED", "Verify your authenticator to accept the handoff");
        throw new Problem(401, "SIGN_IN_REQUIRED", "Sign in to continue");
      }
      const [company] = await db.select().from(companies).where(eq(companies.id, installation.companyId));
      if (!company) throw new Problem(404, "COMPANY_NOT_FOUND", "Company not found");
      return { company, actor };
    },
  });

  const authorizePermit: AuthorizePermitAccess = async (db, request) => {
    const { auth, clock, authSecret } = runtime();
    const actor = await requireActor(auth, request);
    const installation = await installationFrom(db);
    const time = await clock();
    const term = installation && await licenseFrom(db, installation.id);
    if (!installation || !term || status(term, time) !== "active" ||
        await hasAdminRole(db, actor.id, installation.companyId) || !await verifyAccessSession(db, actor))
      throw new Problem(403, "MEMBER_REQUIRED", "Sign in as a verified operational employee");
    const [company] = await db.select().from(companies).where(eq(companies.id, installation.companyId));
    const [member] = await db.select().from(companyUsers).where(and(
      eq(companyUsers.companyId, installation.companyId), eq(companyUsers.authUserId, actor.id)));
    if (!company || !member || member.disabledAt) throw new Problem(403, "MEMBER_REQUIRED", "Employee access required");
    if (installation.permitPause && request.method !== "GET")
      throw new Problem(409, "PLANT_CONTINGENCY", "Digital permit actions are paused under the plant contingency procedure.");
    const managedDraftScope = request.method !== "GET" && deviceKey &&
      hasOfflineDevice(request, offlineDeviceProof(authSecret, deviceKey, installation.id)) ? installation.permitEpoch : undefined;
    return { company, member, sessionId: actor.sessionId, managedDraftScope, now: time.now, licenseStarts: term.startsAt, licenseEnds: term.endsAt };
  };
  registerNotifications(app, context?.db!, authorizePermit);
  registerDailyDrafts(app, context?.db, authorizePermit);
  const authorizeCompanyPermit: import("./daily-permit-access.js").AuthorizeCompanyPermitAccess = async (db, request) => {
    const { auth, clock } = runtime();
    const actor = await requireActor(auth, request);
    const installation = await requireAdministrator(db, actor);
    const time = await clock();
    const term = await licenseFrom(db, installation.id);
    if (!term || status(term, time) !== "active")
      throw new Problem(403, "ACTIVE_LICENSE_REQUIRED", "An active license and trusted plant clock are required");
    const handoff = await companyHandoff(db, installation.companyId);
    if (!handoff?.acceptedAt || handoff.clientUserId !== actor.id)
      throw new Problem(403, "COMPANY_ADMIN_REQUIRED", "Sign in as the Company Admin to open this register");
    const [company] = await db.select().from(companies).where(eq(companies.id, installation.companyId));
    if (!company) throw new Problem(404, "COMPANY_NOT_FOUND", "Company not found");
    return { company, now: time.now, licenseEnds: term.endsAt, employeeId: handoff.recipientId };
  };
  registerPermitChanges(app, context?.db, context?.permitChanges, authorizePermit, authorizeCompanyPermit);
  registerDailyApprovals(app, context?.db!, authorizePermit, authorizeCompanyPermit);
  registerVehicleEntries(app, context?.db!, authorizePermit, authorizeCompanyPermit);
  registerPermitReceipts(app, context?.db!, authorizePermit);
  registerPermitAreas(app, context?.db, authorizeOnboarding);
  registerPermitAreaAssignments(app, context, authorizeOnboarding);
  registerContractors(app, context?.db, authorizeOnboarding);
  registerCompanyUsers(app, context, {
    admin: authorizeOnboarding,
    activeCompany: async (db, time) => {
      const installation = await installationFrom(db);
      if (!installation || status(await licenseFrom(db, installation.id), time) !== "active")
        throw new Problem(403, "ACTIVE_LICENSE_REQUIRED", "An active license and trusted plant clock are required");
      return installation.companyId;
    },
  });

  const routes = app.withTypeProvider<TypeBoxTypeProvider>();
  routes.post("/api/setup/managed-drafts", {
    schema: {
      operationId: "enrollOfflineDraftDevice",
      body: Type.Object({ code: Type.String({ minLength: 1, maxLength: 256 }) }, { additionalProperties: false }),
      response: { 200: Type.Object({ enrolled: Type.Literal(true) }), ...failure },
    },
  }, async (request, reply) => {
    const { db, authSecret } = runtime();
    const access = await authorizePermit(db, request);
    const installation = await installationFrom(db);
    if (!deviceKey || !installation || !matchesSecret(request.body.code, deviceKey))
      throw new Problem(403, "MANAGED_DEVICE_REQUIRED", "Use the enrollment code supplied by plant IT.");
    const proof = offlineDeviceProof(authSecret, deviceKey, installation.id);
    reply.header("Set-Cookie", `${offlineDeviceCookie}=${proof}; Secure; HttpOnly; SameSite=Strict; Path=/; Max-Age=31536000`);
    await db.insert(audit).values({
      event: "device.offline_drafts_enrolled", actor: access.member.authUserId!, target: installation.id, detail: {},
    });
    return { enrolled: true as const };
  });

  routes.get("/api/setup", {
    schema: { operationId: "readSetup", response: { 200: stateSchema, ...failure } },
  }, async (request, reply): Promise<Static<typeof stateSchema>> => {
    const { db, auth, clock, authSecret } = runtime();
    if (!await databaseReady(db)) throw unavailable();
    const installation = await installationFrom(db);
    if (!installation) return { stage: "bootstrap" };
    const current = await getSession(auth, request);
    if (!current) {
      const handoff = await companyHandoff(db, installation.companyId);
      const [supportContact] = handoff?.acceptedAt && handoff.clientUserId ? await db.select({
        name: companyUsers.name, email: companyUsers.email,
      }).from(companyUsers).innerJoin(administrators, and(
        eq(administrators.companyId, companyUsers.companyId), eq(administrators.userId, companyUsers.authUserId),
      )).where(and(
        eq(companyUsers.companyId, installation.companyId), eq(companyUsers.id, handoff.recipientId),
        eq(companyUsers.authUserId, handoff.clientUserId), isNull(companyUsers.disabledAt),
      )) : [];
      return { stage: "sign-in", supportContact };
    }
    const actor = { id: current.user.id, sessionId: current.session.id };
    const account = { name: current.user.name, email: current.user.email };
    const requireMfa = mfaRequired();
    const enrolled = hasEnrolledAuthenticator(current.user);
    if (!await hasAdminRole(db, actor.id, installation.companyId)) {
      const [member] = await db.select().from(companyUsers).where(and(
        eq(companyUsers.companyId, installation.companyId), eq(companyUsers.authUserId, actor.id),
      ));
      if (!member || member.disabledAt) return { stage: "unauthorized" };
      const time = await clock();
      const term = await licenseFrom(db, installation.id);
      const memberLicense = status(term, time);
      if (!term || memberLicense !== "active") return { stage: "member-restricted", license: { status: memberLicense } };
      if (requireMfa && !enrolled) return { stage: "enroll" };
      if (requireMfa && !await verifyAccessSession(db, actor)) return { stage: "verify" };
      const accessForMs = Math.max(1, Math.min(term.endsAt.getTime() - time.now.getTime(), current.session.expiresAt.getTime() - Date.now()));
      reply.header("x-ptw-access-recheck-in", String(accessForMs));
      const handoff = await companyHandoff(db, installation.companyId);
      if (handoff && !handoff.acceptedAt && handoff.recipientId === member.id) return { stage: "handoff", account };
      const [company] = await db.select({ name: companies.displayName }).from(companies).where(eq(companies.id, installation.companyId));
      return { stage: "member", account, permitPause: !!installation.permitPause, employeeWorkspace: { companyName: company?.name ?? "Permit to Work", employeeId: member.id, vehicleEntry: vehiclePilotEnabled(),
        storageScope: installation.permitEpoch,
        offlineDrafts: deviceKey ? {
          installationId: installation.id,
          enrolled: hasOfflineDevice(request, offlineDeviceProof(authSecret, deviceKey, installation.id)),
          editForMs: Math.min(accessForMs, 30 * 60 * 1000),
        } : undefined,
        ...await employeeWorkspaceAccess(db, installation.companyId, member, enrolled, time.now) } };
    }
    if (requireMfa && !enrolled) return { stage: "enroll" };
    if (requireMfa && !await verifyAdmin(db, actor, installation.companyId)) {
      return { stage: "verify" };
    }
    const term = await licenseFrom(db, installation.id);
    const time = await clock();
    const currentStatus = status(term, time);
    if (term && currentStatus === "active")
      reply.header("x-ptw-access-recheck-in", String(term.endsAt.getTime() - time.now.getTime()));
    const license = term
      ? { status: currentStatus, startsAt: term.startsAt.toISOString(), endsAt: term.endsAt.toISOString() }
      : { status: currentStatus };
    const handoff = currentStatus === "active" ? await companyHandoff(db, installation.companyId) : undefined;
    const provider = await providerCanSetUp(db, installation.companyId, actor);
    const [client] = provider ? await db.select({ name: companies.displayName }).from(companies)
      .where(eq(companies.id, installation.companyId)) : [];
    return {
      account,
      ...(client && { providerSetup: {
        administratorName: current.user.name, clientName: client.name,
        handoffPending: Boolean(handoff && !handoff.acceptedAt),
      } }),
      ...(handoff?.clientUserId === actor.id && { onboardingComplete: true as const, companyAdminId: handoff.recipientId }),
      stage: currentStatus === "active" ? "company" : currentStatus === "not-installed" ? "activate" : "restricted",
      permitPause: !!installation.permitPause,
      vehicleEntry: vehiclePilotEnabled(),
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

  routes.get("/api/company-settings/roles", {
    schema: { operationId: "readPermitRoles", response: { 200: rolesSchema, ...failure } },
  }, async request => {
    const { db, clock, auth } = runtime();
    const company = await readHierarchy(db, clock, await requireActor(auth, request));
    if (!company.hierarchyLevels) throw new Problem(409, "LEVELS_REQUIRED", "Save hierarchy levels first");
    const roles = await db.select().from(permitRoles).where(eq(permitRoles.companyId, company.id))
      .orderBy(permitRoles.name);
    return { roles, groups: permitPermissions, examples: roleExamples };
  });

  routes.put("/api/company-settings/roles", {
    schema: { operationId: "savePermitRole", body: permitRoleSchema, response: { 200: permitRoleSchema, ...failure } },
  }, async request => {
    const { db, clock, auth } = runtime();
    const actor = await requireActor(auth, request);
    const { id, revision } = request.body;
    const name = request.body.name.trim();
    const permissions = permissionIds.filter(permission => request.body.permissions.includes(permission));
    return db.transaction(async tx => {
      await lockInstallation(tx);
      const company = await readHierarchy(tx, clock, actor);
      if (!company.hierarchyLevels) throw new Problem(409, "LEVELS_REQUIRED", "Save hierarchy levels first");
      if (!name) throw new Problem(400, "ROLE_NAME_REQUIRED", "Enter a role name");
      if (permissions.length !== request.body.permissions.length)
        throw new Problem(400, "INVALID_PERMISSION", "Choose permissions from the permit catalog");
      const roles = await tx.select().from(permitRoles).where(eq(permitRoles.companyId, company.id));
      const current = roles.find(role => role.id === id);
      const matches = current?.name === name && current.permissions.length === permissions.length &&
        permissions.every((permission, index) => permission === current.permissions[index]);
      if (current && matches && (current.revision === revision || current.revision === revision + 1))
        return current;
      if ((current?.revision ?? 0) !== revision)
        throw new Problem(409, "ROLE_CHANGED", "This role changed elsewhere. Reopen the saved role to edit it.");
      if (roles.some(role => role.id !== id && role.name.toLowerCase() === name.toLowerCase()))
        throw new Problem(400, "DUPLICATE_ROLE", "That role name is already in use");

      if (!current) {
        const [deleted] = await tx.select({ id: audit.id }).from(audit)
          .where(and(eq(audit.event, "permit_role.deleted"), eq(audit.target, id))).limit(1);
        if (deleted)
          throw new Problem(409, "ROLE_CHANGED", "This role was deleted. Start a new role to recreate it.");
      }

      const saved = { id, name, permissions, revision: revision + 1 };
      if (current) {
        await tx.update(permitRoles).set(saved).where(and(eq(permitRoles.id, id), eq(permitRoles.companyId, company.id)));
      } else {
        await tx.insert(permitRoles).values({ ...saved, companyId: company.id });
      }
      await tx.insert(audit).values({
        event: current ? "permit_role.updated" : "permit_role.created",
        actor: actor.id,
        target: id,
        detail: { name, revision: String(saved.revision), permissions: permissions.join(",") },
      });
      return saved;
    });
  });

  routes.delete("/api/company-settings/roles/:id", {
    schema: {
      operationId: "deletePermitRole",
      params: Type.Object({ id: uuidSchema }),
      querystring: Type.Object({ revision: Type.String({ pattern: "^[1-9][0-9]*$", maxLength: 10 }) }),
      response: { 200: Type.Object({ result: Type.Literal("deleted") }), ...failure },
    },
  }, async request => {
    const { db, clock, auth } = runtime();
    const actor = await requireActor(auth, request);
    const { id } = request.params;
    return db.transaction(async tx => {
      await lockInstallation(tx);
      const company = await readHierarchy(tx, clock, actor);
      if (!company.hierarchyLevels) throw new Problem(409, "LEVELS_REQUIRED", "Save hierarchy levels first");
      const scope = and(eq(permitRoles.companyId, company.id), eq(permitRoles.id, id));
      const [role] = await tx.select().from(permitRoles).where(scope);
      if (!role) return { result: "deleted" as const };
      if (String(role.revision) !== request.query.revision)
        throw new Problem(409, "ROLE_CHANGED", "This role changed elsewhere. Reload the saved role before deleting it.");

      const [employee] = await tx.select({ id: companyUsers.id }).from(companyUsers)
        .where(eq(companyUsers.roleId, id)).limit(1);
      const [assignment] = await tx.select({ id: permitAreaAssignments.id }).from(permitAreaAssignments)
        .where(eq(permitAreaAssignments.roleId, id)).limit(1);
      if (employee || assignment) {
        const message = employee && assignment ? "This role is used by employees and area assignments." :
          employee ? "This role is used as an employee’s default role." :
            "This role is part of the area assignment history.";
        throw new Problem(409, "ROLE_IN_USE", message);
      }

      await tx.delete(permitRoles).where(scope);
      await tx.insert(audit).values({
        event: "permit_role.deleted",
        actor: actor.id,
        target: role.id,
        detail: { name: role.name, revision: String(role.revision), permissions: role.permissions.join(",") },
      });
      return { result: "deleted" as const };
    });
  });

  routes.get("/api/company-settings/structure", {
    schema: { operationId: "readOrganization", response: {
      200: Type.Object({ companyName: Type.String(), timeZones: Type.Array(Type.String()), hierarchy: hierarchySchema, units: Type.Array(unitSchema) }), ...failure,
    } },
  }, async (request) => {
    const { db, clock, auth } = runtime();
    const actor = await requireActor(auth, request);
    return db.transaction(async tx => {
      await lockInstallation(tx);
      const company = await readHierarchy(tx, clock, actor);
      if (!company.hierarchyLevels) throw new Problem(409, "LEVELS_REQUIRED", "Save hierarchy levels first");
      const units = await tx.select().from(organizationUnits)
        .where(eq(organizationUnits.companyId, company.id)).orderBy(organizationUnits.createdAt);
      return { companyName: company.displayName, timeZones: [...zones], hierarchy: company.hierarchyLevels, units };
    });
  });

  routes.put("/api/company-settings/structure", {
    schema: { operationId: "saveOrganizationUnit", body: Type.Object({
      hierarchyRevision: Type.Integer({ minimum: 1 }), unit: unitSchema,
    }), response: { 200: unitSchema, ...failure } },
  }, async request => {
    const { db, clock, auth } = runtime();
    const actor = await requireActor(auth, request);
    const { hierarchyRevision, unit } = request.body;
    const { id, parentId, levelId, timeZone, revision } = unit;
    const name = unit.name.trim();
    if (!name) throw new Problem(400, "NAME_REQUIRED", "Enter a unit name");
    return db.transaction(async tx => {
      await lockInstallation(tx);
      const company = await readHierarchy(tx, clock, actor);
      const hierarchy = company.hierarchyLevels;
      if (!hierarchy || hierarchy.revision !== hierarchyRevision)
        throw new Problem(409, "LEVELS_CHANGED", "Hierarchy levels changed. Reload the structure.");
      const units = await tx.select().from(organizationUnits).where(eq(organizationUnits.companyId, company.id));
      const parent = units.find(row => row.id === parentId);
      const index = hierarchy.levels.findIndex(level => level.id === levelId);
      // A null parent means the company. Each edge advances exactly one level, ruling out cycles.
      if (index < 1 || (index === 1 ? parentId !== null : !parent || parent.levelId !== hierarchy.levels[index - 1]?.id))
        throw new Problem(400, "INVALID_PARENT", "Choose a parent at the preceding level");
      if (levelId === hierarchy.plantId) {
        if (!timeZone || !zones.has(timeZone)) throw new Problem(400, "INVALID_ZONE", "Select a valid plant time zone");
      } else if (timeZone !== null) throw new Problem(400, "NOT_PLANT", "Only plants have a time zone");
      const current = units.find(row => row.id === id);
      if (current && (current.levelId !== levelId || current.parentId !== parentId))
        throw new Problem(400, "INVALID_MOVE", "Existing units must stay under their original parent");
      if ((current?.revision ?? 0) !== revision) {
        if (current && current.revision === revision + 1 && current.name === name && current.timeZone === timeZone)
          return current;
        throw new Problem(409, "UNIT_CHANGED", "This unit changed elsewhere. Reload the structure.");
      }
      if (units.some(row => row.id !== id && row.parentId === parentId && row.name.toLowerCase() === name.toLowerCase()))
        throw new Problem(400, "DUPLICATE_UNIT", "That name is already used under this parent.");
      const saved = { id, name, levelId, parentId, timeZone, revision: revision + 1 };
      if (current) await tx.update(organizationUnits).set({ name, timeZone, revision: saved.revision }).where(eq(organizationUnits.id, id));
      else {
        await tx.insert(organizationUnits).values({ ...saved, companyId: company.id });
        if (levelId === hierarchy.plantId) await insertPlantDefault(tx, id);
      }
      await tx.insert(audit).values({
        event: current ? "organization.unit_updated" : "organization.unit_created", actor: actor.id, target: id,
        detail: { levelId, parentId: parentId ?? company.id, revision: String(saved.revision) },
      });
      return saved;
    });
  });

  routes.get("/api/company-settings/hierarchy", {
    schema: { operationId: "readHierarchyLevels", response: {
      200: Type.Object({ hierarchy: Type.Optional(hierarchySchema) }), ...failure,
    } },
  }, async (request) => {
    const { db, clock, auth } = runtime();
    const company = await readHierarchy(db, clock, await requireActor(auth, request));
    return company.hierarchyLevels ? { hierarchy: company.hierarchyLevels } : {};
  });

  routes.put("/api/company-settings/hierarchy", {
    schema: { operationId: "saveHierarchyLevels", body: hierarchySchema, response: { 200: hierarchySchema, ...failure } },
  }, async (request) => {
    const { db, clock, auth } = runtime();
    const actor = await requireActor(auth, request);
    const { revision, plantId } = request.body;
    const levels = request.body.levels.map(({ id, name }) => ({ id, name: name.trim() }));
    const names = new Set(levels.map(level => level.name.toLowerCase()));
    if (names.has("") || names.size !== levels.length || new Set(levels.map(level => level.id)).size !== levels.length) {
      throw new Problem(400, "INVALID_LEVELS", "Give each level a unique name and identity");
    }
    if (!levels.slice(1).some(level => level.id === plantId)) {
      throw new Problem(400, "INVALID_PLANT", "Choose a plant level below the company root");
    }
    return db.transaction(async (tx) => {
      await lockInstallation(tx);
      const company = await readHierarchy(tx, clock, actor);
      const current = company.hierarchyLevels;
      if (current && current.levels[0]?.id !== levels[0]?.id) {
        throw new Problem(409, "ROOT_CHANGED", "Reload the saved company root before editing");
      }
      if ((current?.revision ?? 0) !== revision) {
        // A repeated save after a lost response may already be the current revision.
        if (current && current.revision === revision + 1 && current.plantId === plantId &&
            current.levels.length === levels.length && current.levels.every((level, index) =>
              level.id === levels[index]?.id && level.name === levels[index]?.name)) return current;
        throw new Problem(409, "HIERARCHY_CHANGED", "Hierarchy levels changed elsewhere. Reload before editing.");
      }
      if (current) {
        const used = await tx.select({ levelId: organizationUnits.levelId }).from(organizationUnits)
          .where(eq(organizationUnits.companyId, company.id));
        const deepest = Math.max(0, ...used.map(row => current.levels.findIndex(l => l.id === row.levelId)));
        if (deepest && (plantId !== current.plantId ||
            current.levels.slice(0, deepest + 1).some((l, i) => l.id !== levels[i]?.id)))
          throw new Problem(400, "LEVEL_IN_USE", "Keep the plant designation and order of levels already in use. You can rename them or add levels below.");
      }
      const hierarchy = { levels, plantId, revision: revision + 1 };
      await tx.update(companies).set({ hierarchyLevels: hierarchy }).where(eq(companies.id, company.id));
      await tx.insert(audit).values({
        event: "company.hierarchy_saved", actor: actor.id, target: company.id,
        detail: { revision: String(hierarchy.revision), plantId },
      });
      return hierarchy;
    });
  });

  routes.get("/api/company-settings", {
    schema: { operationId: "readCompanySettings", response: { 200: settingsSchema, ...failure } },
  }, async (request) => {
    const { db, auth, clock } = runtime();
    const actor = await requireActor(auth, request);
    const installation = await authorizeSettings(db, clock, actor);
    const [company] = await db.select().from(companies).where(eq(companies.id, installation.companyId));
    if (!company) throw new Problem(503, "SETTINGS_UNAVAILABLE", "Company settings are unavailable");
    const { displayName, legalName, parentCompany, businessAddress, mainContact, detailsSavedAt } = company;
    if (!await canManageOnboarding(db, installation.companyId, actor)) return { displayName };
    return { displayName, onboarding: {
      legalName: legalName ?? "", parentCompany: parentCompany ?? "", businessAddress: businessAddress ?? "", mainContact: mainContact ?? "",
      saved: detailsSavedAt !== null,
    } };
  });

  routes.put("/api/company-settings", {
    schema: {
      operationId: "saveCompanySettings",
      body: Type.Object({
        displayName: settingsSchema.properties.displayName, operationId: uuidSchema,
        onboarding: Type.Optional(Type.Object(detailsFields)),
      }),
      response: { 200: settingsSchema, ...failure },
    },
  }, async (request) => {
    const { db, auth, clock } = runtime();
    const actor = await requireActor(auth, request);
    const { operationId } = request.body;
    const displayName = request.body.displayName.trim();
    if (!displayName) throw new Problem(400, "DISPLAY_NAME_REQUIRED", "Enter a company display name");
    const details = request.body.onboarding;
    const onboarding = details && {
      legalName: details.legalName.trim(), businessAddress: details.businessAddress.trim(),
      mainContact: details.mainContact.trim(),
      ...(details.parentCompany !== undefined && { parentCompany: details.parentCompany.trim() }),
    };
    const result = { displayName, ...(onboarding && { onboarding: { ...onboarding, saved: true } }) };
    const digest = createHash("sha256").update(JSON.stringify(result)).digest("hex");
    return db.transaction(async (tx) => {
      await lockInstallation(tx);
      const installation = await authorizeSettings(tx, clock, actor);
      if (onboarding) await requireOnboardingAccess(tx, installation.companyId, actor);
      const [previous] = await tx.select().from(receipts).where(and(
        eq(receipts.installationId, installation.id), eq(receipts.actorId, actor.id), eq(receipts.operationId, operationId),
      ));
      if (previous) {
        if (previous.digest !== digest) throw new Problem(409, "OPERATION_CONFLICT", "This operation was used for different settings");
        return previous.result;
      }
      const [saved] = await tx.update(companies).set({
        displayName, ...(onboarding && { ...onboarding, detailsSavedAt: (await clock()).now }),
      })
        .where(eq(companies.id, installation.companyId)).returning({ displayName: companies.displayName });
      if (!saved) throw new Problem(503, "SETTINGS_UNAVAILABLE", "Company settings are unavailable");
      await tx.insert(receipts).values({ installationId: installation.id, actorId: actor.id, operationId, digest, result });
      await tx.insert(audit).values({
        event: onboarding ? "company.details_saved" : "company.renamed",
        actor: actor.id, target: installation.companyId, detail: { operationId },
      });
      return result;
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
    if (receipt.result.onboarding) await requireOnboardingAccess(db, installation.companyId, actor);
    return receipt.result;
  });
}
