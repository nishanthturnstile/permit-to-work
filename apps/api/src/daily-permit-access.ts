import { and, eq, isNull, notExists } from "drizzle-orm";
import type { FastifyRequest } from "fastify";
import type { Reader } from "./db/database.js";
import {
  administrators,
  companies,
  companyUsers,
  organizationUnits,
  permitAreaAssignments,
  permitAreas,
  permitRoles,
  user,
} from "./db/schema.js";
import { assignmentStatus, dayInPlant } from "./permit-area-assignments.js";

export type PermitAccess = {
  company: typeof companies.$inferSelect;
  member: typeof companyUsers.$inferSelect;
  now: Date;
  sessionId: string;
  managedDraftScope?: string;
  licenseStarts: Date;
  licenseEnds: Date;
};
export type AuthorizePermitAccess = (db: Reader, request: FastifyRequest) => Promise<PermitAccess>;

export type CompanyPermitAccess = Pick<PermitAccess, "company" | "now" | "licenseEnds"> & { employeeId: string };
export type AuthorizeCompanyPermitAccess = (db: Reader, request: FastifyRequest) => Promise<CompanyPermitAccess>;

export async function activePermitGrants(db: Reader, { company, now }: Pick<PermitAccess, "company" | "now">, employeeId?: string) {
  const grants = await db
    .select({
      assignment: permitAreaAssignments,
      plantId: permitAreas.plantId,
      role: permitRoles,
      zone: organizationUnits.timeZone,
      employee: {
        id: companyUsers.id,
        name: companyUsers.name,
        disabledAt: companyUsers.disabledAt,
        authUserId: companyUsers.authUserId,
        enrolled: user.twoFactorEnabled,
      },
    })
    .from(permitAreaAssignments)
    .innerJoin(permitRoles, eq(permitRoles.id, permitAreaAssignments.roleId))
    .innerJoin(companyUsers, eq(companyUsers.id, permitAreaAssignments.employeeId))
    .innerJoin(permitAreas, eq(permitAreas.id, permitAreaAssignments.areaId))
    .innerJoin(organizationUnits, eq(organizationUnits.id, permitAreas.plantId))
    .leftJoin(user, eq(user.id, companyUsers.authUserId))
    .where(and(
      eq(companyUsers.companyId, company.id),
      eq(permitRoles.companyId, company.id),
      eq(organizationUnits.companyId, company.id),
      eq(organizationUnits.levelId, company.hierarchyLevels?.plantId ?? company.id),
      isNull(permitAreaAssignments.revokedAt),
      notExists(db.select({ id: administrators.userId }).from(administrators).where(and(
        eq(administrators.companyId, company.id),
        eq(administrators.userId, companyUsers.authUserId),
      ))),
      employeeId ? eq(companyUsers.id, employeeId) : undefined,
    ))
    .orderBy(permitAreaAssignments.id);
  return grants.filter(({ assignment, employee, zone }) =>
    zone && assignmentStatus(assignment, employee, dayInPlant(now, zone)) === "active"
  );
}

export const approvalPermissions = { approve: "permit.approve", return: "permit.review", reject: "permit.reject" };
export const editableSubmissionStatuses = ["returned", "recalled"] as const;
export const closablePermitStatuses = ["approved", "legacy_hold"] as const;
export const issuedPermitStatuses = [...closablePermitStatuses, "held", "closed", "revoked", "cancelled"] as const;
export const areaInterventionPermission = "permit.intervene_area";
export const plantInterventionPermission = "permit.intervene_plant";
type Grants = Awaited<ReturnType<typeof activePermitGrants>>;

export function interventionCoverage(grants: Grants) {
  return {
    area: grants.filter(({ role }) => role.permissions.includes(areaInterventionPermission)),
    plant: grants.filter(({ role, assignment, plantId }) =>
      assignment.areaId === plantId && role.permissions.includes(plantInterventionPermission)),
  };
}

export function hasPermitPermission(grants: Grants, permission: string) {
  return grants.some((grant) => grant.role.permissions.includes(permission));
}

export function requesterCanRead(grants: Grants) {
  return ["permit.view", "permit.submit", "permit.create"].some((permission) => hasPermitPermission(grants, permission));
}

export function requesterCanEdit(grants: Grants) {
  return hasPermitPermission(grants, "permit.create") && hasPermitPermission(grants, "permit.edit_draft");
}

export function approvalCoverageKey(areaId: string, employeeId: string) {
  return `${areaId}:${employeeId}`;
}

export function approvalCoverage(grants: Grants) {
  const approvers = new Set<string>();
  const safety = new Set<string>();
  for (const { assignment, employee, role } of grants) {
    const key = approvalCoverageKey(assignment.areaId, employee.id);
    if (role.permissions.includes(approvalPermissions.approve)) approvers.add(key);
    if (role.permissions.includes("permit.safety_approve")) safety.add(key);
  }
  return { areaOwner: approvers, safety: new Set([...safety].filter((key) => approvers.has(key))) };
}

export function missingApprovalCoverage(
  row: { areaId: string; status: string; ownerId: string; safetyId: string },
  coverage: ReturnType<typeof approvalCoverage>,
) {
  if (row.status !== "area_owner" && row.status !== "safety") return;
  if (row.status === "area_owner" &&
      !coverage.areaOwner.has(approvalCoverageKey(row.areaId, row.ownerId)))
    return "area_owner" as const;
  if (!coverage.safety.has(approvalCoverageKey(row.areaId, row.safetyId)))
    return "safety" as const;
}
