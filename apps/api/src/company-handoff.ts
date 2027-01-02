import { randomUUID } from "node:crypto";
import { and, eq, inArray, isNull } from "drizzle-orm";
import type { FastifyInstance, FastifyRequest } from "fastify";
import type { TypeBoxTypeProvider } from "@fastify/type-provider-typebox";
import { Type } from "typebox";
import { mfaRequired, retainInternalProviderAccess } from "./config.js";
import { lockInstallation, type Database, type Reader } from "./db/database.js";
import {
  administrators, audit, companies, companyHandoffs, companyUsers, contractors, organizationUnits,
  permitAreaAssignments, permitAreas, permitRoles, session, user, verification,
} from "./db/schema.js";
import type { Actor } from "./identity.js";
import { uuidSchema, type Clock } from "./license.js";
import { assignmentStatus, dayInPlant } from "./permit-area-assignments.js";
import { Problem, problemResponse } from "./problems.js";

const nullableText = Type.Union([Type.String(), Type.Null()]);
const personSchema = Type.Object({
  id: uuidSchema, name: Type.String(), email: Type.String(), activated: Type.Boolean(),
  authenticatorReady: Type.Boolean(),
});
const offerSchema = Type.Object({
  id: uuidSchema, recipient: personSchema, offeredAt: Type.String(), acceptedAt: nullableText,
  retainsProviderAccess: Type.Boolean(),
});
const coverageSchema = Type.Object({ name: nullableText, covered: Type.Boolean() });
const reviewSchema = Type.Object({
  companyName: Type.String(),
  checks: Type.Array(Type.Object({
    step: Type.String(), label: Type.String(), ready: Type.Boolean(), detail: Type.String(),
  })),
  areas: Type.Array(Type.Object({
    id: uuidSchema, plantId: uuidSchema, plant: Type.String(), name: Type.String(),
    owner: coverageSchema, secondApprover: coverageSchema,
  })),
  candidates: Type.Array(personSchema),
  ready: Type.Boolean(),
  offer: Type.Union([offerSchema, Type.Null()]),
  provider: Type.Boolean(), retainsProviderAccess: Type.Boolean(),
  mfaRequired: Type.Boolean(),
});
const receiptSchema = Type.Object({ acceptedAt: Type.String() });
const recipientSchema = Type.Object({
  companyName: Type.String(), offer: offerSchema,
});
const failure = {
  400: problemResponse, 401: problemResponse, 403: problemResponse, 404: problemResponse,
  409: problemResponse, 413: problemResponse, 415: problemResponse, 429: problemResponse, 500: problemResponse, 503: problemResponse,
};

type Company = typeof companies.$inferSelect;
type Handoff = typeof companyHandoffs.$inferSelect;
const recipientFields = {
  id: companyUsers.id, name: companyUsers.name, email: companyUsers.email, authUserId: companyUsers.authUserId,
  disabledAt: companyUsers.disabledAt, enrolled: user.twoFactorEnabled,
};
type Recipient = Pick<typeof companyUsers.$inferSelect, "id" | "name" | "email" | "authUserId"> & {
  enrolled: boolean | null;
};
type Access = (db: Reader, request: FastifyRequest) => Promise<{ company: Company; actor: Actor }>;

function personView(person: Recipient) {
  return { id: person.id, name: person.name, email: person.email, activated: Boolean(person.authUserId), authenticatorReady: Boolean(person.enrolled) };
}

function offerView(handoff: Handoff, person: Recipient) {
  return {
    id: handoff.id, recipient: personView(person), offeredAt: handoff.startedAt.toISOString(),
    acceptedAt: handoff.acceptedAt?.toISOString() ?? null, retainsProviderAccess: retainInternalProviderAccess(),
  };
}

export async function companyHandoff(db: Reader, companyId: string) {
  const [row] = await db.select().from(companyHandoffs).where(eq(companyHandoffs.companyId, companyId));
  return row;
}

async function findRecipient(db: Reader, companyId: string, recipientId: string) {
  const [person] = await db.select(recipientFields).from(companyUsers)
    .leftJoin(user, eq(user.id, companyUsers.authUserId))
    .where(and(eq(companyUsers.companyId, companyId), eq(companyUsers.id, recipientId)));
  return person;
}

async function summarize(db: Reader, company: Company, now: Date) {
  const units = await db.select().from(organizationUnits).where(eq(organizationUnits.companyId, company.id)).orderBy(organizationUnits.name);
  const plants = new Map(units.filter(unit => unit.levelId === company.hierarchyLevels?.plantId).map(plant => [plant.id, plant]));
  const areas = await db.select({
    id: permitAreas.id, plantId: permitAreas.plantId, name: permitAreas.name,
    ownerId: permitAreas.ownerId, secondApproverId: permitAreas.secondApproverId,
  }).from(permitAreas).innerJoin(organizationUnits, eq(organizationUnits.id, permitAreas.plantId))
    .where(eq(organizationUnits.companyId, company.id)).orderBy(permitAreas.name);
  const people = await db.select(recipientFields).from(companyUsers).leftJoin(user, eq(user.id, companyUsers.authUserId))
    .where(eq(companyUsers.companyId, company.id)).orderBy(companyUsers.name, companyUsers.email);
  const roles = await db.select().from(permitRoles).where(eq(permitRoles.companyId, company.id));
  const assignments = await db.select({ assignment: permitAreaAssignments }).from(permitAreaAssignments)
    .innerJoin(permitAreas, eq(permitAreas.id, permitAreaAssignments.areaId))
    .innerJoin(organizationUnits, eq(organizationUnits.id, permitAreas.plantId))
    .where(and(eq(organizationUnits.companyId, company.id), isNull(permitAreaAssignments.revokedAt)));
  const directory = await db.select({ id: contractors.id }).from(contractors)
    .where(and(eq(contractors.companyId, company.id), eq(contractors.active, true)));
  const personById = new Map(people.map(person => [person.id, person]));
  const roleById = new Map(roles.map(role => [role.id, role]));
  const areaById = new Map(areas.map(area => [area.id, area]));
  const daysByPlant = new Map([...plants.values()].flatMap(plant => plant.timeZone
    ? [[plant.id, dayInPlant(now, plant.timeZone)] as const] : []));
  const coverage = new Map<string, Set<string>>();
  for (const { assignment } of assignments) {
    const area = areaById.get(assignment.areaId);
    const person = personById.get(assignment.employeeId);
    const day = area && daysByPlant.get(area.plantId);
    if (!day || !person || !roleById.get(assignment.roleId)?.permissions.includes("permit.approve") ||
      assignmentStatus(assignment, person, day) !== "active") continue;
    const approvers = coverage.get(assignment.areaId) ?? new Set<string>();
    approvers.add(assignment.employeeId);
    coverage.set(assignment.areaId, approvers);
  }
  function contact(areaId: string, id: string | null) {
    return {
      name: id ? personById.get(id)?.name ?? null : null,
      covered: Boolean(id && coverage.get(areaId)?.has(id)),
    };
  }

  const handoff = await companyHandoff(db, company.id);
  const candidates = people.filter(person => !person.disabledAt);
  const checks = [
    { step: "company", label: "Company details", ready: Boolean(company.detailsSavedAt), detail: company.detailsSavedAt ? company.displayName : "Save company details" },
    { step: "levels", label: "Hierarchy levels", ready: Boolean(company.hierarchyLevels), detail: company.hierarchyLevels ? company.hierarchyLevels.levels.length + " levels" : "Save the hierarchy levels" },
    { step: "structure", label: "Organization structure", ready: plants.size > 0, detail: plants.size ? plants.size + (plants.size === 1 ? " plant" : " plants") : "Create a plant" },
    { step: "roles", label: "Roles and permissions", ready: roles.length > 0, detail: roles.length ? roles.length + (roles.length === 1 ? " role" : " roles") : "Create a role" },
    { step: "users", label: "Users", ready: candidates.length > 0, detail: candidates.length ? candidates.length + (candidates.length === 1 ? " available user" : " available users") : "Add a client administrator in Users" },
    { step: "areas", label: "Areas", ready: plants.size > 0 && [...plants.keys()].every(id => areaById.has(id)),
      detail: areas.length ? areas.length + (areas.length === 1 ? " area" : " areas") : "Add a plant to create its Default Area" },
    { step: "assignments", label: "Employee assignments", ready: assignments.length > 0,
      detail: assignments.length ? assignments.length + (assignments.length === 1 ? " saved assignment" : " saved assignments") : "Assign an employee to an area" },
    { step: "contractors", label: "Contractors", ready: true,
      detail: directory.length ? directory.length + (directory.length === 1 ? " active contractor" : " active contractors") : "Optional · no active contractors" },
  ];
  const recipient = handoff && personById.get(handoff.recipientId);
  return {
    companyName: company.displayName, checks,
    areas: areas.map(area => ({
      id: area.id, plantId: area.plantId, name: area.name, plant: plants.get(area.plantId)?.name ?? "Plant",
      owner: contact(area.id, area.ownerId), secondApprover: contact(area.id, area.secondApproverId),
    })),
    candidates: candidates.map(personView),
    ready: checks.every(check => check.ready),
    offer: handoff && recipient ? offerView(handoff, recipient) : null,
  };
}

export function registerCompanyHandoff(
  app: FastifyInstance,
  context: { db: Database; clock: Clock } | undefined,
  access: { review: Access; member: Access; provider: (db: Reader, companyId: string, actor: Actor) => Promise<boolean> },
) {
  function runtime() {
    if (!context) throw new Error("No setup runtime configured");
    return context;
  }
  async function trustedNow() {
    const time = await runtime().clock();
    if (!time.trusted) throw new Problem(403, "CLOCK_UNTRUSTED", "A trusted plant clock is required");
    return time.now;
  }
  async function requireProvider(db: Reader, companyId: string, actor: Actor) {
    if (!await access.provider(db, companyId, actor))
      throw new Problem(403, "PROVIDER_SETUP_REQUIRED", "Only the setup administrator can prepare the handoff");
  }
  async function requireRecipient(db: Reader, companyId: string, actor: Actor) {
    const handoff = await companyHandoff(db, companyId);
    const person = handoff && await findRecipient(db, companyId, handoff.recipientId);
    if (!handoff || !person || person.disabledAt || person.authUserId !== actor.id)
      throw new Problem(404, "HANDOFF_NOT_FOUND", "No handoff is available for this account");
    return { handoff, person };
  }

  const routes = app.withTypeProvider<TypeBoxTypeProvider>();
  routes.get("/api/company-settings/review", {
    schema: { operationId: "readCompanyReview", response: { 200: reviewSchema, ...failure } },
  }, request => runtime().db.transaction(async tx => {
    await lockInstallation(tx);
    const { company, actor } = await access.review(tx, request);
    const review = await summarize(tx, company, await trustedNow());
    const provider = await access.provider(tx, company.id, actor);
    return { ...review, provider, mfaRequired: mfaRequired(), retainsProviderAccess: retainInternalProviderAccess() };
  }));

  routes.post("/api/company-settings/handoff", {
    schema: { operationId: "offerCompanyHandoff", body: Type.Object({ recipientId: uuidSchema }),
      response: { 200: offerSchema, ...failure } },
  }, request => runtime().db.transaction(async tx => {
    await lockInstallation(tx);
    const { company, actor } = await access.review(tx, request);
    await requireProvider(tx, company.id, actor);
    const now = await trustedNow();
    const recipient = await findRecipient(tx, company.id, request.body.recipientId);
    if (!recipient || recipient.disabledAt || recipient.authUserId === actor.id)
      throw new Problem(400, "HANDOFF_RECIPIENT_INVALID", "Choose an available employee as the client administrator");
    const current = await companyHandoff(tx, company.id);
    if (current) {
      if (!current.acceptedAt && current.providerUserId === actor.id && current.recipientId === recipient.id)
        return offerView(current, recipient);
      throw new Problem(409, "HANDOFF_EXISTS", "A handoff has already been offered or accepted");
    }
    if (!(await summarize(tx, company, now)).ready)
      throw new Problem(409, "ONBOARDING_INCOMPLETE", "Complete the required setup items before offering handoff");
    const [offer] = await tx.insert(companyHandoffs).values({
      id: randomUUID(), companyId: company.id, providerUserId: actor.id, recipientId: recipient.id, startedAt: now,
    }).returning();
    await tx.insert(audit).values({
      event: "company.handoff_offered", actor: actor.id, target: company.id,
      detail: { handoffId: offer!.id, recipientId: recipient.id },
    });
    return offerView(offer!, recipient);
  }));

  routes.post("/api/company-settings/handoff/cancel", {
    schema: { operationId: "cancelCompanyHandoff", body: Type.Object({ id: uuidSchema }),
      response: { 200: Type.Object({ cancelled: Type.Literal(true) }), ...failure } },
  }, request => runtime().db.transaction(async tx => {
    await lockInstallation(tx);
    const { company, actor } = await access.review(tx, request);
    await requireProvider(tx, company.id, actor);
    const current = await companyHandoff(tx, company.id);
    if (!current) return { cancelled: true as const };
    if (current.id !== request.body.id || current.acceptedAt)
      throw new Problem(409, "HANDOFF_CHANGED", "This handoff has changed. Refresh the review.");
    await tx.delete(companyHandoffs).where(eq(companyHandoffs.companyId, company.id));
    await tx.insert(audit).values({
      event: "company.handoff_cancelled", actor: actor.id, target: company.id, detail: { handoffId: current.id },
    });
    return { cancelled: true as const };
  }));

  routes.get("/api/setup/handoff", {
    schema: { operationId: "readHandoffInvitation", response: { 200: recipientSchema, ...failure } },
  }, async request => {
    const { db } = runtime();
    const { company, actor } = await access.member(db, request);
    const { handoff, person } = await requireRecipient(db, company.id, actor);
    return { companyName: company.displayName, offer: offerView(handoff, person) };
  });

  routes.post("/api/setup/handoff/accept", {
    schema: { operationId: "acceptCompanyHandoff", body: Type.Object({ id: uuidSchema }), response: { 200: receiptSchema, ...failure } },
  }, request => runtime().db.transaction(async tx => {
    await lockInstallation(tx);
    const { company, actor } = await access.member(tx, request);
    const { handoff } = await requireRecipient(tx, company.id, actor);
    if (handoff.id !== request.body.id)
      throw new Problem(409, "HANDOFF_CHANGED", "This handoff has changed. Refresh the invitation.");
    if (handoff.acceptedAt && handoff.clientUserId === actor.id)
      return { acceptedAt: handoff.acceptedAt.toISOString() };
    if (handoff.acceptedAt) throw new Problem(409, "HANDOFF_CHANGED", "This handoff has already been accepted");
    const now = await trustedNow();
    if (!(await summarize(tx, company, now)).ready)
      throw new Problem(409, "ONBOARDING_INCOMPLETE", "Ask the setup administrator to complete the remaining setup items");
    const retainProvider = retainInternalProviderAccess();
    const provider = and(
      eq(administrators.companyId, company.id), eq(administrators.userId, handoff.providerUserId),
      eq(administrators.providerSetup, true),
    );
    const providerGrant = retainProvider
      ? await tx.select({ userId: administrators.userId }).from(administrators).where(provider)
      : await tx.delete(administrators).where(provider).returning({ userId: administrators.userId });
    if (providerGrant.length !== 1)
      throw new Problem(409, "PROVIDER_CHANGED", "The provider assignment changed. Ask the setup administrator to prepare a new handoff");
    await tx.insert(administrators).values({ companyId: company.id, userId: actor.id, providerSetup: false }).onConflictDoNothing();
    await tx.update(companyHandoffs).set({ acceptedAt: now, clientUserId: actor.id }).where(eq(companyHandoffs.companyId, company.id));
    if (!retainProvider) {
      await tx.delete(session).where(eq(session.userId, handoff.providerUserId));
      const pending = await tx.delete(verification).where(eq(verification.value, handoff.providerUserId))
        .returning({ identifier: verification.identifier });
      if (pending.length) await tx.delete(verification).where(inArray(
        verification.identifier, pending.map(({ identifier }) => "2fa-attempts-" + identifier),
      ));
    }
    await tx.insert(audit).values({
      event: "company.handoff_accepted", actor: actor.id, target: company.id,
      detail: { handoffId: handoff.id, providerUserId: handoff.providerUserId, recipientId: handoff.recipientId,
        ...(retainProvider && { providerAccessRetained: "true" }) },
    });
    return { acceptedAt: now.toISOString() };
  }));
}
