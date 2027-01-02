import { and, desc, eq, isNull } from "drizzle-orm";
import type { FastifyInstance, FastifyRequest } from "fastify";
import type { TypeBoxTypeProvider } from "@fastify/type-provider-typebox";
import { Type, type Static } from "typebox";
import { mfaRequired } from "./config.js";
import { lockInstallation, type Database, type Reader } from "./db/database.js";
import { audit, companies, companyUsers, organizationUnits, permitAreaAssignments, permitAreas, permitRoles, user } from "./db/schema.js";
import type { Actor } from "./identity.js";
import { uuidSchema, type Clock } from "./license.js";
import { Problem, problemResponse } from "./problems.js";

const dateString = Type.String({ pattern: "^[0-9]{4}-[0-9]{2}-[0-9]{2}$" });
const optionalDate = Type.Union([dateString, Type.Null()]);
const fields = {
  id: uuidSchema,
  employeeId: uuidSchema,
  roleId: uuidSchema,
  validFrom: dateString,
  validTo: optionalDate,
};
const assignmentInput = Type.Object(fields);
const statusSchema = Type.Union([
  Type.Literal("active"), Type.Literal("scheduled"), Type.Literal("expired"),
  Type.Literal("revoked"), Type.Literal("disabled"), Type.Literal("pending"),
]);
const assignmentSchema = Type.Object({
  ...fields,
  employeeName: Type.String(),
  employeeEmail: Type.String(),
  roleName: Type.String(),
  status: statusSchema,
  revocationReason: Type.Union([Type.String(), Type.Null()]),
});
const coverageSchema = Type.Object({
  name: Type.String(),
  employeeId: uuidSchema,
  covered: Type.Boolean(),
  detail: Type.String(),
});
const rosterSchema = Type.Object({
  timeZone: Type.String(),
  today: dateString,
  areas: Type.Array(Type.Object({ id: uuidSchema, name: Type.String() })),
  areaId: uuidSchema,
  employees: Type.Array(Type.Object({
    id: uuidSchema, name: Type.String(), email: Type.String(), roleId: uuidSchema,
  })),
  roles: Type.Array(Type.Object({ id: uuidSchema, name: Type.String() })),
  assignments: Type.Array(assignmentSchema),
  owner: Type.Union([coverageSchema, Type.Null()]),
  secondApprover: Type.Union([coverageSchema, Type.Null()]),
});
const failure = {
  400: problemResponse, 401: problemResponse, 403: problemResponse, 404: problemResponse,
  409: problemResponse, 413: problemResponse, 415: problemResponse, 429: problemResponse,
  500: problemResponse, 503: problemResponse,
};

type Company = typeof companies.$inferSelect;
type Assignment = typeof permitAreaAssignments.$inferSelect;
type Access = (db: Reader, request: FastifyRequest) => Promise<{ company: Company; actor: Actor }>;

export function dayInPlant(now: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone, year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(now);
  return ["year", "month", "day"].map(type => parts.find(part => part.type === type)!.value).join("-");
}

function validDay(day: string) {
  const parsed = new Date(day + "T00:00:00.000Z");
  return day >= "0001-01-01" && Number.isFinite(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === day;
}

export function assignmentStatus(
  row: Assignment,
  employee: { disabledAt: Date | null; authUserId: string | null; enrolled: boolean | null },
  today: string,
): Static<typeof statusSchema> {
  if (row.revokedAt) return "revoked";
  if (employee.disabledAt) return "disabled";
  if (row.validFrom > today) return "scheduled";
  if (row.validTo && row.validTo < today) return "expired";
  if (!employee.authUserId || (mfaRequired() && !employee.enrolled)) return "pending";
  return "active";
}

export async function employeeWorkspaceAccess(
  db: Reader, companyId: string, member: typeof companyUsers.$inferSelect, enrolled: boolean, now: Date,
) {
  const grants = await db.select({ assignment: permitAreaAssignments, permissions: permitRoles.permissions,
    timeZone: organizationUnits.timeZone,
  }).from(permitAreaAssignments)
    .innerJoin(permitRoles, eq(permitRoles.id, permitAreaAssignments.roleId))
    .innerJoin(permitAreas, eq(permitAreas.id, permitAreaAssignments.areaId))
    .innerJoin(organizationUnits, eq(organizationUnits.id, permitAreas.plantId))
    .where(and(eq(permitAreaAssignments.employeeId, member.id), isNull(permitAreaAssignments.revokedAt),
      eq(permitRoles.companyId, companyId), eq(organizationUnits.companyId, companyId)));
  const active = grants.filter(({ assignment, timeZone }) => timeZone &&
    assignmentStatus(assignment, { ...member, enrolled }, dayInPlant(now, timeZone)) === "active");
  const permissions = new Set(active.flatMap((grant) => grant.permissions));
  return {
    canCreate: permissions.has("permit.create"),
    canReview: ["permit.review", "permit.approve", "permit.reject", "permit.vehicle_gate", "permit.intervene_area", "permit.intervene_plant"].some(permission => permissions.has(permission)),
    draftAreaIds: [...new Set(active.filter((grant) => grant.permissions.includes("permit.create"))
      .map((grant) => grant.assignment.areaId))].sort(),
  };
}

async function areaScope(db: Reader, company: Company, plantId: string, areaId?: string) {
  const [plant] = await db.select().from(organizationUnits).where(and(
    eq(organizationUnits.companyId, company.id), eq(organizationUnits.id, plantId),
  ));
  if (!plant?.timeZone || plant.levelId !== company.hierarchyLevels?.plantId)
    throw new Problem(404, "PLANT_NOT_FOUND", "Choose a saved plant");
  const areas = await db.select().from(permitAreas).where(eq(permitAreas.plantId, plantId)).orderBy(permitAreas.name);
  const area = areas.find(row => row.id === (areaId ?? plantId));
  if (!area) throw new Problem(404, "AREA_NOT_FOUND", "Choose an area in the selected plant");
  return { timeZone: plant.timeZone, areas, area };
}

async function roster(db: Reader, companyId: string, scope: Awaited<ReturnType<typeof areaScope>>, now: Date) {
  const { area, areas, timeZone } = scope;
  const today = dayInPlant(now, timeZone);
  const people = await db.select({
    id: companyUsers.id, name: companyUsers.name, email: companyUsers.email, roleId: companyUsers.roleId,
    disabledAt: companyUsers.disabledAt, authUserId: companyUsers.authUserId, enrolled: user.twoFactorEnabled,
  }).from(companyUsers).leftJoin(user, eq(user.id, companyUsers.authUserId))
    .where(eq(companyUsers.companyId, companyId)).orderBy(companyUsers.name, companyUsers.email);
  const roles = await db.select({ id: permitRoles.id, name: permitRoles.name, permissions: permitRoles.permissions })
    .from(permitRoles).where(eq(permitRoles.companyId, companyId)).orderBy(permitRoles.name);
  const rows = await db.select().from(permitAreaAssignments)
    .where(eq(permitAreaAssignments.areaId, area.id)).orderBy(desc(permitAreaAssignments.createdAt));
  const peopleById = new Map(people.map(person => [person.id, person]));
  const rolesById = new Map(roles.map(role => [role.id, role]));
  const assignments = rows.flatMap(row => {
    const person = peopleById.get(row.employeeId);
    const role = rolesById.get(row.roleId);
    if (!person || !role) return [];
    return [{ ...row, employeeName: person.name, employeeEmail: person.email,
      roleName: role.name, status: assignmentStatus(row, person, today) }];
  });

  function coverage(employeeId: string | null) {
    if (!employeeId) return null;
    const person = peopleById.get(employeeId);
    if (!person) return null;
    const approvalGrants = assignments.filter(assignment => assignment.employeeId === employeeId &&
      rolesById.get(assignment.roleId)?.permissions.includes("permit.approve"));
    const covered = approvalGrants.some(grant => grant.status === "active");
    let detail = "Needs a role with Approve permit in this area";
    if (covered) detail = "Active approval assignment";
    else if (person.disabledAt) detail = "Employee account disabled";
    else if (approvalGrants.some(grant => grant.status === "pending")) detail = "Employee account setup pending";
    else if (approvalGrants.some(grant => grant.status === "scheduled")) detail = "Approval assignment is scheduled";
    else if (approvalGrants.some(grant => grant.status === "expired")) detail = "Approval assignment has expired";
    else if (approvalGrants.some(grant => grant.status === "revoked")) detail = "Approval assignment was revoked";
    return { employeeId, name: person.name, covered, detail };
  }

  return {
    today, timeZone, areas: [...areas].sort((a, b) => Number(b.id === b.plantId) - Number(a.id === a.plantId)),
    areaId: area.id, employees: people.filter(person => !person.disabledAt), roles, assignments,
    owner: coverage(area.ownerId), secondApprover: coverage(area.secondApproverId),
  };
}

export function registerPermitAreaAssignments(
  app: FastifyInstance, context: { db: Database; clock: Clock } | undefined, authorize: Access,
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

  const routes = app.withTypeProvider<TypeBoxTypeProvider>();
  routes.get("/api/company-settings/assignments/:plantId", {
    schema: { operationId: "readAreaAssignments", params: Type.Object({ plantId: uuidSchema }),
      querystring: Type.Object({ areaId: Type.Optional(uuidSchema) }), response: { 200: rosterSchema, ...failure } },
  }, request => runtime().db.transaction(async tx => {
    await lockInstallation(tx);
    const { company } = await authorize(tx, request);
    const scope = await areaScope(tx, company, request.params.plantId, request.query.areaId);
    return roster(tx, company.id, scope, await trustedNow());
  }));

  const scopeParams = { plantId: uuidSchema, areaId: uuidSchema };
  routes.post("/api/company-settings/assignments/:plantId/:areaId", {
    schema: { operationId: "createAreaAssignment", params: Type.Object(scopeParams),
      body: assignmentInput, response: { 200: rosterSchema, ...failure } },
  }, request => runtime().db.transaction(async tx => {
    await lockInstallation(tx);
    const { company, actor } = await authorize(tx, request);
    const { plantId, areaId } = request.params;
    const scope = await areaScope(tx, company, plantId, areaId);
    const now = await trustedNow();
    const { id, employeeId, roleId, validFrom, validTo } = request.body;
    if (!validDay(validFrom) || (validTo !== null && (!validDay(validTo) || validTo < validFrom)))
      throw new Problem(400, "INVALID_ASSIGNMENT_DATES", "Enter valid dates with Valid to on or after Valid from");

    const [existing] = await tx.select().from(permitAreaAssignments).where(eq(permitAreaAssignments.id, id));
    if (existing) {
      if (existing.areaId === areaId && existing.employeeId === employeeId && existing.roleId === roleId &&
          existing.validFrom === validFrom && existing.validTo === validTo)
        return roster(tx, company.id, scope, now);
      throw new Problem(409, "ASSIGNMENT_ID_IN_USE", "A different assignment already uses this identity");
    }

    const [employee] = await tx.select({ id: companyUsers.id }).from(companyUsers).where(and(
      eq(companyUsers.companyId, company.id), eq(companyUsers.id, employeeId), isNull(companyUsers.disabledAt),
    ));
    const [role] = await tx.select({ id: permitRoles.id }).from(permitRoles).where(and(
      eq(permitRoles.companyId, company.id), eq(permitRoles.id, roleId),
    ));
    if (!employee || !role)
      throw new Problem(400, "INVALID_EMPLOYEE_OR_ROLE", "Choose an available employee and a saved role");

    const assignments = await tx.select().from(permitAreaAssignments).where(and(
      eq(permitAreaAssignments.areaId, areaId), eq(permitAreaAssignments.employeeId, employeeId),
      eq(permitAreaAssignments.roleId, roleId), isNull(permitAreaAssignments.revokedAt),
    ));
    if (assignments.some(row => (!row.validTo || row.validTo >= validFrom) && (!validTo || validTo >= row.validFrom)))
      throw new Problem(409, "ASSIGNMENT_OVERLAP", "This employee already has this role in the area during those dates");

    await tx.insert(permitAreaAssignments).values({ id, areaId, employeeId, roleId, validFrom, validTo, createdAt: now });
    await tx.insert(audit).values({
      event: "permit_area_assignment.created", actor: actor.id, target: id,
      detail: { plantId, areaId, employeeId, roleId, validFrom, validTo: validTo ?? "" },
    });
    return roster(tx, company.id, scope, now);
  }));

  routes.post("/api/company-settings/assignments/:plantId/:areaId/:id/revoke", {
    schema: { operationId: "revokeAreaAssignment", params: Type.Object({ ...scopeParams, id: uuidSchema }),
      body: Type.Object({ reason: Type.String({ minLength: 1, maxLength: 500 }) }), response: { 200: rosterSchema, ...failure } },
  }, request => runtime().db.transaction(async tx => {
    await lockInstallation(tx);
    const { company, actor } = await authorize(tx, request);
    const { plantId, areaId, id } = request.params;
    const scope = await areaScope(tx, company, plantId, areaId);
    const now = await trustedNow();
    const reason = request.body.reason.trim();
    if (!reason) throw new Problem(400, "REVOCATION_REASON_REQUIRED", "Enter a reason for revoking this assignment");
    const [assignment] = await tx.select().from(permitAreaAssignments)
      .where(and(eq(permitAreaAssignments.id, id), eq(permitAreaAssignments.areaId, areaId)));
    if (!assignment) throw new Problem(404, "ASSIGNMENT_NOT_FOUND", "Select an assignment in this area");
    if (assignment.revokedAt) {
      if (assignment.revocationReason === reason) return roster(tx, company.id, scope, now);
      throw new Problem(409, "ASSIGNMENT_ALREADY_REVOKED", "This assignment has already been revoked");
    }
    if (assignment.validTo && assignment.validTo < dayInPlant(now, scope.timeZone))
      throw new Problem(409, "ASSIGNMENT_EXPIRED", "This assignment has already expired");
    await tx.update(permitAreaAssignments).set({ revokedAt: now, revocationReason: reason })
      .where(eq(permitAreaAssignments.id, id));
    await tx.insert(audit).values({
      event: "permit_area_assignment.revoked", actor: actor.id, target: id,
      detail: { plantId, areaId, reason },
    });
    return roster(tx, company.id, scope, now);
  }));
}
