import { createHash, randomBytes } from "node:crypto";
import type { TypeBoxTypeProvider } from "@fastify/type-provider-typebox";
import { and, eq, sql } from "drizzle-orm";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { Type } from "typebox";
import { lockInstallation, type Reader, type Transaction } from "./db/database.js";
import { audit, companies, companyHandoffs, companyUsers, organizationUnits, permitRoles, session, user } from "./db/schema.js";
import { createProvisioner, type Actor } from "./identity.js";
import { uuidSchema } from "./license.js";
import { Problem, problemResponse } from "./problems.js";
import type { SetupContext } from "./setup.js";

const profileFields = {
  id: uuidSchema,
  name: Type.String({ minLength: 1, maxLength: 120 }),
  email: Type.String({ minLength: 3, maxLength: 254 }),
  roleId: uuidSchema,
  unitId: uuidSchema,
  jobTitle: Type.String({ maxLength: 120 }),
  phone: Type.String({ maxLength: 50 }),
  location: Type.String({ maxLength: 160 }),
  revision: Type.Integer({ minimum: 0 }),
};
const profileSchema = Type.Object(profileFields);
const userSchema = Type.Object({
  ...profileFields,
  status: Type.Union([Type.Literal("pending"), Type.Literal("active"), Type.Literal("disabled")]),
});
const namedOption = Type.Object({ id: uuidSchema, name: Type.String() });
const failure = {
  400: problemResponse, 401: problemResponse, 403: problemResponse, 404: problemResponse,
  409: problemResponse, 413: problemResponse, 415: problemResponse, 429: problemResponse,
  500: problemResponse, 503: problemResponse,
};
const byId = Type.Object({ id: uuidSchema });
const invitationMs = 24 * 60 * 60 * 1000;

type Company = typeof companies.$inferSelect;
type CompanyUser = typeof companyUsers.$inferSelect;

function userView(row: CompanyUser) {
  const { id, name, email, roleId, unitId, jobTitle, phone, location, revision } = row;
  return { id, name, email, roleId, unitId, jobTitle, phone, location, revision,
    status: row.disabledAt ? "disabled" as const : row.authUserId ? "active" as const : "pending" as const };
}

function inviteDigest(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

async function findProfile(db: Reader, companyId: string, id: string) {
  const [row] = await db.select().from(companyUsers)
    .where(and(eq(companyUsers.companyId, companyId), eq(companyUsers.id, id)));
  return row;
}

async function emailInUse(db: Reader, email: string) {
  const [existing] = await db.select({ id: user.id }).from(user).where(sql`lower(${user.email}) = ${email}`);
  return Boolean(existing);
}

export function registerCompanyUsers(
  app: FastifyInstance,
  context: SetupContext | undefined,
  access: {
    admin: (db: Reader, request: FastifyRequest) => Promise<{ company: Company; actor: Actor }>;
    activeCompany: (db: Reader, now: { now: Date; trusted: boolean }) => Promise<string>;
  },
) {
  function runtime() {
    if (!context) throw new Error("No setup runtime configured");
    return context;
  }
  async function adminWrite<T>(request: FastifyRequest, write: (tx: Transaction, company: Company, actor: Actor) => Promise<T>) {
    return runtime().db.transaction(async tx => {
      await lockInstallation(tx);
      const { company, actor } = await access.admin(tx, request);
      return write(tx, company, actor);
    });
  }
  async function requireProfile(db: Reader, companyId: string, id: string) {
    const row = await findProfile(db, companyId, id);
    if (!row) throw new Problem(404, "USER_NOT_FOUND", "User not found");
    return row;
  }

  const routes = app.withTypeProvider<TypeBoxTypeProvider>();
  routes.get("/api/company-settings/users", {
    schema: { operationId: "readCompanyUsers", response: {
      200: Type.Object({ users: Type.Array(userSchema), roles: Type.Array(namedOption), units: Type.Array(namedOption) }), ...failure,
    } },
  }, async request => {
    const { db } = runtime();
    const { company } = await access.admin(db, request);
    const profiles = await db.select().from(companyUsers).where(eq(companyUsers.companyId, company.id)).orderBy(companyUsers.name);
    const roles = await db.select({ id: permitRoles.id, name: permitRoles.name }).from(permitRoles)
      .where(eq(permitRoles.companyId, company.id)).orderBy(permitRoles.name);
    const units = await db.select().from(organizationUnits).where(eq(organizationUnits.companyId, company.id));
    const unitsById = new Map(units.map(unit => [unit.id, unit]));
    return {
      users: profiles.map(userView), roles,
      units: units.map(unit => {
        const path = [unit.name];
        for (let parent = unitsById.get(unit.parentId ?? ""); parent; parent = unitsById.get(parent.parentId ?? "")) {
          path.unshift(parent.name);
        }
        return { id: unit.id, name: [company.displayName, ...path].join(" / ") };
      }).sort((first, second) => first.name.localeCompare(second.name)),
    };
  });

  routes.put("/api/company-settings/users", {
    schema: { operationId: "saveCompanyUser", body: profileSchema, response: { 200: userSchema, ...failure } },
  }, request => adminWrite(request, async (tx, company, actor) => {
    const { id, revision, unitId, roleId } = request.body;
    const name = request.body.name.trim();
    const email = request.body.email.trim().toLowerCase();
    if (!name || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
      throw new Problem(400, "INVALID_PROFILE", "Enter a name and valid email address");
    const profile = { id, name, email, unitId, roleId, jobTitle: request.body.jobTitle.trim(),
      phone: request.body.phone.trim(), location: request.body.location.trim() };
    const current = await findProfile(tx, company.id, id);
    const same = current && Object.entries(profile).every(([field, value]) => current[field as keyof typeof profile] === value);
    if (same && (current.revision === revision || current.revision === revision + 1)) return userView(current);
    if ((current?.revision ?? 0) !== revision)
      throw new Problem(409, "USER_CHANGED", "User details changed elsewhere. Reopen the saved user.");
    if (current?.disabledAt) throw new Problem(409, "USER_DISABLED", "This user is disabled");
    if (current?.authUserId && current.email !== email)
      throw new Problem(409, "SIGN_IN_EMAIL_FIXED", "The sign-in email is fixed after account activation");
    if (current?.email !== email) {
      const [duplicate] = await tx.select({ id: companyUsers.id }).from(companyUsers)
        .where(eq(companyUsers.email, email));
      if (duplicate || await emailInUse(tx, email))
        throw new Problem(409, "EMAIL_IN_USE", "That email address is already in use");
    }
    const [role] = await tx.select({ id: permitRoles.id }).from(permitRoles)
      .where(and(eq(permitRoles.companyId, company.id), eq(permitRoles.id, roleId)));
    const [unit] = await tx.select({ id: organizationUnits.id }).from(organizationUnits)
      .where(and(eq(organizationUnits.companyId, company.id), eq(organizationUnits.id, unitId)));
    if (!role || !unit) throw new Problem(400, "INVALID_ASSIGNMENT", "Choose a saved role and organization unit");
    const values = { ...profile, revision: revision + 1 };
    const [saved] = current
      ? await tx.update(companyUsers).set({
        ...values,
        ...(current.email !== email ? { invitationDigest: null, invitationExpiresAt: null } : {}),
      }).where(and(eq(companyUsers.id, id), eq(companyUsers.companyId, company.id))).returning()
      : await tx.insert(companyUsers).values({ ...values, companyId: company.id }).returning();
    if (current?.authUserId && current.name !== name)
      await tx.update(user).set({ name }).where(eq(user.id, current.authUserId));
    await tx.insert(audit).values({
      event: current ? "company_user.updated" : "company_user.created",
      actor: actor.id, target: id, detail: { roleId, unitId, revision: String(values.revision) },
    });
    return userView(saved!);
  }));

  routes.post("/api/company-settings/users/:id/invitation", {
    schema: { operationId: "createUserInvitation", params: byId, response: {
      200: Type.Object({ url: Type.String(), expiresAt: Type.String() }), ...failure,
    } },
  }, request => adminWrite(request, async (tx, company, actor) => {
    const profile = await requireProfile(tx, company.id, request.params.id);
    if (profile.authUserId || profile.disabledAt)
      throw new Problem(409, "INVITATION_UNAVAILABLE", "Setup links are available for users awaiting activation");
    const { now } = await runtime().clock();
    const token = randomBytes(32).toString("base64url");
    const expiresAt = new Date(now.getTime() + invitationMs);
    await tx.update(companyUsers).set({ invitationDigest: inviteDigest(token), invitationExpiresAt: expiresAt })
      .where(eq(companyUsers.id, profile.id));
    await tx.insert(audit).values({
      event: "company_user.invited", actor: actor.id, target: profile.id, detail: { expiresAt: expiresAt.toISOString() },
    });
    return { url: `${runtime().origin}/user-activation#${token}`, expiresAt: expiresAt.toISOString() };
  }));

  routes.post("/api/company-settings/users/:id/disable", {
    schema: { operationId: "disableCompanyUser", params: byId, response: { 200: userSchema, ...failure } },
  }, request => adminWrite(request, async (tx, company, actor) => {
    const profile = await requireProfile(tx, company.id, request.params.id);
    if (profile.disabledAt) return userView(profile);
    const [handoff] = await tx.select().from(companyHandoffs).where(eq(companyHandoffs.companyId, company.id));
    if (handoff?.recipientId === profile.id)
      throw new Problem(409, "HANDOFF_RECIPIENT", handoff.acceptedAt
        ? "The client administrator cannot be disabled from the user directory"
        : "Cancel the pending handoff before disabling this user");
    const [disabled] = await tx.update(companyUsers).set({
      disabledAt: (await runtime().clock()).now, invitationDigest: null, invitationExpiresAt: null,
      revision: profile.revision + 1,
    }).where(eq(companyUsers.id, profile.id)).returning();
    if (profile.authUserId) await tx.delete(session).where(eq(session.userId, profile.authUserId));
    await tx.insert(audit).values({
      event: "company_user.disabled", actor: actor.id, target: profile.id, detail: {},
    });
    return userView(disabled!);
  }));

  routes.post("/api/user-activation", {
    schema: { operationId: "activateCompanyUser", body: Type.Object({
      token: Type.String({ pattern: "^[A-Za-z0-9_-]{43}$" }),
      password: Type.String({ minLength: 15, maxLength: 128 }),
    }), response: { 200: Type.Object({ activated: Type.Literal(true) }), ...failure } },
  }, async request => {
    const { db, clock, origin, authSecret } = runtime();
    return db.transaction(async tx => {
      await lockInstallation(tx);
      const time = await clock();
      const companyId = await access.activeCompany(tx, time);
      const [profile] = await tx.select().from(companyUsers).where(and(
        eq(companyUsers.companyId, companyId), eq(companyUsers.invitationDigest, inviteDigest(request.body.token)),
      ));
      if (!profile || profile.authUserId || profile.disabledAt || !profile.invitationExpiresAt || profile.invitationExpiresAt <= time.now)
        throw new Problem(404, "INVITATION_INVALID", "This setup link is invalid, expired or already used");
      if (await emailInUse(tx, profile.email))
        throw new Problem(409, "EMAIL_IN_USE", "This email already has an account. Contact your setup administrator");
      const provisioner = createProvisioner(tx, { origin, authSecret });
      const result = await provisioner.api.signUpEmail({
        body: { name: profile.name, email: profile.email, password: request.body.password },
      });
      await tx.update(companyUsers).set({
        authUserId: result.user.id, invitationDigest: null, invitationExpiresAt: null, revision: profile.revision + 1,
      }).where(eq(companyUsers.id, profile.id));
      await tx.insert(audit).values({ event: "company_user.activated", actor: result.user.id, target: profile.id, detail: {} });
      return { activated: true as const };
    });
  });
}
