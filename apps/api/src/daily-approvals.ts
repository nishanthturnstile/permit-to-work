import { notifyDaily } from "./daily-notifications.js";
import { createHash } from "node:crypto";
import { and, desc, eq, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import type { TypeBoxTypeProvider } from "@fastify/type-provider-typebox";
import { Type, type Static } from "typebox";
import { content, type DraftContent } from "./daily-draft-content.js";
import { loadPhoto, storePhoto, storedPrefix } from "./daily-evidence.js";
import {
  activePermitGrants, approvalCoverage, approvalPermissions as permissions, closablePermitStatuses, editableSubmissionStatuses, hasPermitPermission as has, interventionCoverage, issuedPermitStatuses,
  missingApprovalCoverage, requesterCanEdit, requesterCanRead, type AuthorizeCompanyPermitAccess, type AuthorizePermitAccess, type PermitAccess,
} from "./daily-permit-access.js";
import { approvalStage as stageSchema, permitStatus as statusSchema, permitSummary as summary, permitListQuery,
  permitList, listPermits, listRequestInbox, requestInbox, requestInboxQuery, permitNumber, listPermitRequests, permitRequests, permitRequestsQuery,
  permitActivity, readCompanyActivity } from "./daily-permit-list.js";
import { listPermitQueue, permitQueue, permitQueueQuery } from "./permit-queue-list.js";
import { dailySafetyCatalog, safetyCatalog, validateSubmissionSafety } from "./daily-safety.js";
import { lockInstallation, type Database, type Reader, type Transaction } from "./db/database.js";
import { audit, dailyDrafts, dailyPermitRevisions, dailyPermitDecisions, dailyPermitClosures, dailyPermitNumbers, permitAreas, companyUsers, organizationUnits } from "./db/schema.js";
import { uuidSchema } from "./license.js";
import { dayInPlant } from "./permit-area-assignments.js";
import { readPlant } from "./permit-areas.js";
import { Problem, problemResponse } from "./problems.js";
import { linkedVehicleForWork, linkedVehicleSchema } from "./vehicle-entry.js";
import { vehicleWorkIsBlocked } from "./vehicle-work-interruption.js";


const actionSchema = Type.Union([Type.Literal("approve"), Type.Literal("return"), Type.Literal("reject")]);
const interventionAction = Type.Union([Type.Literal("hold"), Type.Literal("reject"), Type.Literal("cancel")]);
export type PermitStatus = Static<typeof statusSchema>;
export type ApprovalStage = Static<typeof stageSchema>;
export type ApprovalAction = Static<typeof actionSchema>;
type InterventionAction = Static<typeof interventionAction>;
const requesterAction = Type.Union([Type.Literal("recall"), Type.Literal("cancel")]);
export type DecisionStage = ApprovalStage | "hold" | "intervention" | "requester_recall" | "requester_cancel";
export type DecisionAction = ApprovalAction | InterventionAction | "recall";

const photoSchema = Type.String({ minLength: 1, maxLength: 1500000 });
const snapshotSchema = Type.Object({
  content,
  catalog: safetyCatalog,
  profileVersion: Type.Integer(),
  requesterName: Type.String(),
  employeeName: Type.String(),
  contractorName: Type.String(),
  unitName: Type.String(),
  plantName: Type.String(),
  areaName: Type.String(),
  zone: Type.String(),
  ownerName: Type.String(),
  safetyName: Type.String(),
});
export type PermitSnapshot = Static<typeof snapshotSchema>;
export type DecisionDetail = {
  actorName: string;
  grantId: string;
  roleId: string;
  roleName: string;
  safetyGrantId?: string;
  reason: string;
  statement: string;
  photos: string[];
  digest: string;
};
type Submission = typeof dailyPermitRevisions.$inferSelect;
type Grants = Awaited<ReturnType<typeof activePermitGrants>>;

const permitParams = Type.Object({ id: uuidSchema, revision: Type.String({ pattern: "^[1-9][0-9]{0,8}$" }) });
const detail = Type.Object({
  vehicle: Type.Optional(linkedVehicleSchema),
  ...summary.properties,
  employeeId: uuidSchema,
  isCurrentRevision: Type.Boolean(),
  submittedAt: Type.String(),
  snapshot: snapshotSchema,
  canEditReturned: Type.Boolean(),
  requesterActions: Type.Array(requesterAction),
  requesterHistory: Type.Array(Type.Object({
    action: requesterAction, actorName: Type.String(), decidedAt: Type.String(), reason: Type.String(),
  })),
  evidenceUnavailable: Type.Boolean(),
  actions: Type.Array(actionSchema),
  interventionActions: Type.Array(interventionAction),
  canClose: Type.Boolean(),
  closure: Type.Optional(Type.Object({
    actorName: Type.String(),
    closedAt: Type.String(),
    photo: Type.Optional(photoSchema),
    photoUnavailable: Type.Boolean(),
  })),
  history: Type.Array(Type.Object({
    revision: Type.Integer(),
    status: statusSchema,
    submittedAt: Type.String(),
  })),
  decisions: Type.Array(Type.Object({
    stage: stageSchema,
    action: actionSchema,
    actorName: Type.String(),
    roleName: Type.String(),
    decidedAt: Type.String(),
    reason: Type.String(),
    statement: Type.String(),
    photos: Type.Array(photoSchema),
  })),
  interventions: Type.Array(Type.Object({
    action: interventionAction,
    actorName: Type.String(),
    roleName: Type.String(),
    decidedAt: Type.String(),
    reason: Type.String(),
    photos: Type.Array(photoSchema),
    photoUnavailable: Type.Boolean(),
  })),
});
const decisionBody = Type.Object({
  operationId: uuidSchema,
  stage: stageSchema,
  action: actionSchema,
  reason: Type.String({ maxLength: 3000 }),
  photos: Type.Array(photoSchema, { maxItems: 3, uniqueItems: true }),
}, { additionalProperties: false });

const actions = ["approve", "return", "reject"] as const;
const failure = {
  400: problemResponse,
  401: problemResponse,
  403: problemResponse,
  404: problemResponse,
  409: problemResponse,
  413: problemResponse,
  503: problemResponse,
};

export const approvalProfileEnabled = () => process.env.PTW_DAILY_APPROVALS_ENABLED === "true";

export async function latestSubmission(db: Reader, id: string) {
  const [row] = await db.select().from(dailyPermitRevisions)
    .where(eq(dailyPermitRevisions.permitId, id)).orderBy(desc(dailyPermitRevisions.revision)).limit(1);
  return row;
}

function revisionScope(id: string, revision: number) {
  return and(eq(dailyPermitRevisions.permitId, id), eq(dailyPermitRevisions.revision, revision));
}

function requesterActions(status: PermitStatus, grants: Grants): Static<typeof requesterAction>[] {
  if (!has(grants, "permit.submit")) return [];
  if (status === "recalled") return ["cancel"];
  if (status !== "area_owner") return [];
  return requesterCanEdit(grants) ? ["recall", "cancel"] : ["cancel"];
}

function reviewStage(status: PermitStatus): ApprovalStage | undefined {
  return status === "area_owner" || status === "safety" ? status : undefined;
}

function grantsFor(grants: Grants, areaId: string) {
  return grants.filter((grant) => grant.assignment.areaId === areaId);
}

function stageGrant(row: Submission, stage: ApprovalStage, action: ApprovalAction, access: PermitAccess, grants: Grants) {
  if (access.member.id !== (stage === "area_owner" ? row.ownerId : row.safetyId)) return;
  if (stage === "safety" && !has(grants, "permit.safety_approve")) return;
  return grants.find((grant) => grant.role.permissions.includes(permissions[action]));
}

function availableActions(row: Submission, access: PermitAccess, grants: Grants) {
  const stage = reviewStage(row.status);
  if (!stage) return [];
  return actions.filter((action) =>
    (action !== "approve" || (approvalProfileEnabled() && row.finishesAt > access.now)) &&
    stageGrant(row, stage, action, access, grants)
  );
}

async function approvalCoverageNeeded(db: Reader, row: Submission, access: Pick<PermitAccess, "company" | "now">) {
  if (!reviewStage(row.status)) return;
  return missingApprovalCoverage(row, approvalCoverage(await activePermitGrants(db, access)));
}

function canCloseStatus(status: PermitStatus) {
  return closablePermitStatuses.some((candidate) => candidate === status);
}

function interventionGrant(grants: Grants, areaId: string, plantId: string) {
  const coverage = interventionCoverage(grants);
  return coverage.area.find(({ assignment }) => assignment.areaId === areaId)
    ?? coverage.plant.find((grant) => grant.plantId === plantId);
}

function interventionActions(status: PermitStatus): InterventionAction[] {
  if (status === "approved") return ["hold"];
  if (status === "held" || status === "legacy_hold") return ["reject", "cancel"];
  return [];
}

export function canRead(row: Submission, requesterId: string, plantId: string, access: PermitAccess, allGrants: Grants, ownerApproved = false, requesterCancelled = false) {
  const grants = grantsFor(allGrants, row.areaId);
  if (requesterId === access.member.id && requesterCanRead(grants)) return true;
  if (!requesterCancelled && issuedPermitStatuses.some((status) => status === row.status) &&
    (has(grants, "permit.view") || interventionGrant(allGrants, row.areaId, plantId))) return true;
  return actions.some((action) => stageGrant(row, "area_owner", action, access, grants)) ||
    ((row.status === "safety" || row.status === "approved" || ownerApproved) &&
      actions.some((action) => stageGrant(row, "safety", action, access, grants)));
}

function present(row: Submission, number: number, now: Date) {
  return {
    id: row.permitId,
    revision: row.revision,
    number: permitNumber(number),
    status: row.status,
    description: row.snapshot.content.description,
    area: row.snapshot.areaName,
    plant: row.snapshot.plantName,
    unit: row.snapshot.unitName,
    spot: row.snapshot.content.spot,
    contractor: row.snapshot.contractorName,
    start: row.snapshot.content.start,
    finish: row.snapshot.content.finish,
    zone: row.snapshot.zone,
    updatedAt: row.updatedAt.toISOString(),
    serverTime: now.toISOString(),
    finishesAt: row.finishesAt.toISOString(),
    windowElapsed: row.finishesAt <= now,
  };
}

function checkLicensedWindow(window: Pick<Submission, "startsAt" | "finishesAt">, access: PermitAccess) {
  if (window.startsAt < access.licenseStarts || window.finishesAt > access.licenseEnds)
    throw new Problem(409, "WINDOW_LICENSE", "This work window requires uninterrupted installed license coverage");
}

function requestedWindow(draft: DraftContent, zone: string, access: PermitAccess) {
  const today = dayInPlant(access.now, zone);
  const tomorrow = Temporal.PlainDate.from(today).add({ days: 1 }).toString();
  function parse(value: string) {
    try {
      if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(value) ||
          ![today, tomorrow].includes(value.slice(0, 10))) throw new RangeError();
      return Temporal.ZonedDateTime.from(`${value}[${zone}]`, { disambiguation: "reject" });
    } catch {
      throw new Problem(400, "INVALID_WINDOW", "Choose valid start and finish times for today or tomorrow in the plant time zone");
    }
  }
  const start = parse(draft.start);
  const finish = parse(draft.finish);
  const startsAt = new Date(start.epochMilliseconds);
  const finishesAt = new Date(finish.epochMilliseconds);
  if (finishesAt <= startsAt || finishesAt <= access.now)
    throw new Problem(400, "INVALID_WINDOW", "Finish must be after the start and the current time");
  const endDay = finish.subtract({ milliseconds: 1 }).toPlainDate();
  for (let day = start.toPlainDate(); Temporal.PlainDate.compare(day, endDay) <= 0; day = day.add({ days: 1 })) {
    if (day.dayOfWeek === 7)
      throw new Problem(409, "SECURITY_ROUTE_REQUIRED", "Sunday work requires the Security photo route. Ask plant Safety to arrange review.");
  }
  checkLicensedWindow({ startsAt, finishesAt }, access);
  return { startsAt, finishesAt };
}

export function validateSubmission(
  draft: DraftContent,
  access: PermitAccess,
  area: { zone: string; canSubmit: boolean; ownerId: string | null; ownerCovered: boolean; safetyId: string | null },
  photoCount: number,
) {
  if (!approvalProfileEnabled())
    throw new Problem(409, "PROFILE_REQUIRED", "The Daily Work Permit approval profile needs to be enabled for this installation");
  if (!area.canSubmit)
    throw new Problem(403, "SUBMIT_REQUIRED", "You need Submit permit permission for this work area");
  if ((!draft.employeeId && !draft.adHocEmployeeName?.trim()) || !draft.unitId || !photoCount || !draft.description.trim() ||
      !draft.workers.length)
    throw new Problem(400, "INCOMPLETE_PERMIT", "Complete the required location, photo, job and crew fields");
  if (draft.workers.some((worker) => !worker.name.trim()))
    throw new Problem(400, "WORKER_REQUIRED", "Enter a name for every planned worker");
  const crew = draft.workers;
  if (new Set(crew.map(({ id }) => id)).size !== crew.length)
    throw new Problem(400, "WORKER_DUPLICATE", "Each crew entry must have its own roster identity");
  if (!area.ownerId || !area.ownerCovered || area.ownerId === draft.employeeId)
    throw new Problem(409, "AREA_OWNER_REQUIRED", "This area needs an independent Area Owner with Approve permit permission");
  if (!area.safetyId || area.safetyId === draft.employeeId)
    throw new Problem(409, "SAFETY_REVIEWER_REQUIRED", "This area needs an independent Safety approver");
  validateSubmissionSafety(draft);
  return { ownerId: area.ownerId, safetyId: area.safetyId, ...requestedWindow(draft, area.zone, access) };
}

export async function recordSubmission(
  tx: Transaction,
  access: PermitAccess,
  row: Pick<Submission, "permitId" | "revision" | "areaId" | "submissionId" | "submissionDigest" | "ownerId" | "safetyId" | "startsAt" | "finishesAt">,
  snapshot: Omit<PermitSnapshot, "catalog" | "profileVersion">,
) {
  await tx.insert(dailyPermitNumbers).values({ permitId: row.permitId }).onConflictDoNothing({ target: dailyPermitNumbers.permitId });
  await tx.insert(dailyPermitRevisions).values({
    ...row,
    snapshot: { ...snapshot, catalog: dailySafetyCatalog, profileVersion: 1 },
    status: "area_owner",
    submittedAt: access.now,
    updatedAt: access.now,
  });
  await notifyDaily(tx, access, row, "area_owner", row.submissionId);
  await tx.insert(audit).values({
    event: "daily_permit.submitted",
    actor: access.member.authUserId!,
    target: row.permitId,
    occurredAt: access.now,
    detail: { revision: String(row.revision), areaId: row.areaId, ownerId: row.ownerId, safetyId: row.safetyId },
  });
}

async function checkApprovalPrerequisites(tx: Transaction, row: Submission, access: PermitAccess) {
  if (row.finishesAt <= access.now)
    throw new Problem(409, "WINDOW_ELAPSED", "The requested work window has elapsed. Return the permit for changes.");
  checkLicensedWindow(row, access);
  const [area] = await tx.select({ plantId: permitAreas.plantId }).from(permitAreas)
    .where(eq(permitAreas.id, row.areaId));
  const plant = area && await readPlant(tx, access.company, area.plantId);
  if (!plant?.units.some((unit) => unit.id === row.snapshot.content.unitId && unit.areaId === row.areaId))
    throw new Problem(409, "WORKSITE_CHANGED", "The work unit moved. Return the permit for changes.");
  if (row.snapshot.content.employeeId) {
    const [employee] = await tx.select({ disabledAt: companyUsers.disabledAt }).from(companyUsers)
      .where(eq(companyUsers.id, row.snapshot.content.employeeId));
    if (!employee || employee.disabledAt)
      throw new Problem(409, "EMPLOYEE_UNAVAILABLE", "The assigned employee is unavailable. Return the permit for changes.");
  }
  await Promise.all((row.snapshot.content.photos ?? []).map((photo) => loadPhoto(row.permitId, photo)));
}

async function readPhotos(id: string, refs: string[], stage?: string) {
  const photos = [];
  let unavailable = false;
  for (const result of await Promise.allSettled(refs.map((ref) => loadPhoto(id, ref, stage)))) {
    if (result.status === "fulfilled") photos.push(result.value);
    else unavailable = true;
  }
  return { photos, unavailable };
}

function nextStatus(stage: ApprovalStage, action: ApprovalAction) {
  if (action === "return") return "returned";
  if (action === "reject") return "rejected";
  return stage === "area_owner" ? "safety" : "approved";
}

function statement(stage: ApprovalStage, action: ApprovalAction) {
  if (action === "return") return "Returned this revision for correction.";
  if (action === "reject") return "Rejected this revision before issue.";
  return stage === "area_owner"
    ? "Reviewed the work and approved this revision for Safety review."
    : "Reviewed the work, controls and evidence, and approved this revision for issue.";
}

export function registerDailyApprovals(
  app: FastifyInstance, db: Database, authorize: AuthorizePermitAccess, authorizeCompany: AuthorizeCompanyPermitAccess,
) {
  const routes = app.withTypeProvider<TypeBoxTypeProvider>();
  const unavailable = () => new Problem(404, "PERMIT_UNAVAILABLE", "This permit is unavailable in your workspace");
  const notAssigned = () => new Problem(403, "APPROVAL_REQUIRED", "This decision requires the current stage assignment and permission");

  routes.get("/api/daily-permits", {
    schema: { operationId: "listDailyPermits", querystring: permitListQuery, response: { 200: permitList, ...failure } },
  }, async (request) => {
    const access = request.query.queue === "company-register"
      ? await authorizeCompany(db, request)
      : await authorize(db, request);
    return listPermits(db, access, request.query);
  });

  routes.get("/api/daily-permits/my-requests", {
    schema: { operationId: "readRequestInbox", querystring: requestInboxQuery, response: { 200: requestInbox, ...failure } },
  }, async (request) => listRequestInbox(db, await authorize(db, request), request.query));

  routes.get("/api/daily-permits/activity", {
    schema: { operationId: "readCompanyPermitActivity", response: { 200: Type.Object({ employeeId: uuidSchema, activity: permitActivity }), ...failure } },
  }, async (request) => {
    const access = await authorizeCompany(db, request);
    return { employeeId: access.employeeId, activity: await readCompanyActivity(db, access) };
  });

  routes.get("/api/permit-requests", {
    schema: { operationId: "listPermitRequests", querystring: permitRequestsQuery, response: { 200: permitRequests, ...failure } },
  }, async (request, reply) => {
    const access = await authorize(db, request);
    const { recheckAt, ...result } = await listPermitRequests(db, access, request.query);
    if (recheckAt) reply.header("x-ptw-permit-recheck-in", String(Math.ceil(recheckAt - access.now.getTime())));
    return result;
  });

  routes.get("/api/permit-queues", {
    schema: { operationId: "listPermitQueue", querystring: permitQueueQuery, response: { 200: permitQueue, ...failure } },
  }, async (request, reply) => {
    const access = request.query.queue === "company-register"
      ? await authorizeCompany(db, request) : await authorize(db, request);
    const { recheckAt, ...result } = await listPermitQueue(db, access, request.query);
    if (recheckAt) reply.header("x-ptw-permit-recheck-in", String(Math.ceil(recheckAt - access.now.getTime())));
    return result;
  });

  routes.get("/api/daily-permits/:id/:revision", {
    schema: {
      operationId: "readDailyPermit", params: permitParams,
      querystring: Type.Object({ scope: Type.Optional(Type.Literal("company-register")), purpose: Type.Optional(Type.Union([Type.Literal("pdf"), Type.Literal("print")])) }),
      response: { 200: detail, ...failure },
    },
  }, (request) => db.transaction(async (db) => {
    const { id } = request.params;
    const revision = Number(request.params.revision);
    const access = request.query.scope === "company-register"
      ? await authorizeCompany(db, request) : await authorize(db, request);
    const operational = "member" in access ? access : undefined;
    const employeeId = "member" in access ? access.member.id : access.employeeId;
    const grants = operational ? await activePermitGrants(db, operational, employeeId) : [];
    const [found] = await db.select({
      row: dailyPermitRevisions, requesterId: dailyDrafts.requesterId, currentArea: dailyDrafts.areaId,
      number: dailyPermitNumbers.number, plantId: permitAreas.plantId,
      vehicleWorkBlocked: vehicleWorkIsBlocked(db, dailyPermitRevisions.permitId, dailyPermitRevisions.revision),
    }).from(dailyPermitRevisions)
      .innerJoin(dailyDrafts, eq(dailyDrafts.id, dailyPermitRevisions.permitId))
      .innerJoin(dailyPermitNumbers, eq(dailyPermitNumbers.permitId, dailyPermitRevisions.permitId))
      .innerJoin(permitAreas, eq(permitAreas.id, dailyPermitRevisions.areaId))
      .innerJoin(companyUsers, eq(companyUsers.id, dailyDrafts.requesterId))
      .where(and(revisionScope(id, revision), eq(companyUsers.companyId, access.company.id)));
    if (!found) throw unavailable();
    const { row, requesterId, currentArea, number, plantId, vehicleWorkBlocked } = found;
    const released = new Set((await db.select({ revision: dailyPermitDecisions.revision })
      .from(dailyPermitDecisions).where(and(
        eq(dailyPermitDecisions.permitId, id),
        eq(dailyPermitDecisions.stage, "area_owner"),
        eq(dailyPermitDecisions.action, "approve"),
      ))).map((decision) => decision.revision));
    const requesterCancellations = new Set((await db.select({ revision: dailyPermitDecisions.revision })
      .from(dailyPermitDecisions).where(and(
        eq(dailyPermitDecisions.permitId, id), eq(dailyPermitDecisions.stage, "requester_cancel"),
      ))).map((decision) => decision.revision));
    if (operational && !canRead(row, requesterId, plantId, operational, grants,
      released.has(revision), requesterCancellations.has(revision))) throw unavailable();
    const revisions = await db.select({ entry: dailyPermitRevisions, plantId: permitAreas.plantId }).from(dailyPermitRevisions)
      .innerJoin(permitAreas, eq(permitAreas.id, dailyPermitRevisions.areaId))
      .where(eq(dailyPermitRevisions.permitId, id)).orderBy(desc(dailyPermitRevisions.revision));
    const decisions = await db.select().from(dailyPermitDecisions)
      .where(and(eq(dailyPermitDecisions.permitId, id), eq(dailyPermitDecisions.revision, revision)))
      .orderBy(dailyPermitDecisions.decidedAt, dailyPermitDecisions.stage);
    const [requesterEvidence, decisionEvidence] = await Promise.all([
      readPhotos(id, row.snapshot.content.photos ?? []),
      Promise.all(decisions.map((decision) => readPhotos(id, decision.detail.photos,
        `${decision.stage === "intervention" ? "intervention" : "safety"}/${revision}`))),
    ]);
    const scoped = grantsFor(grants, row.areaId);
    const coverageNeeded = await approvalCoverageNeeded(db, row, access);
    const draftGrants = grantsFor(grants, currentArea);
    const participant = operational && [requesterId, row.ownerId, row.safetyId].includes(employeeId);
    const current = revisions[0]?.entry.revision === revision;
    const [closure] = row.status === "closed" ? await db.select().from(dailyPermitClosures)
      .where(and(eq(dailyPermitClosures.permitId, id), eq(dailyPermitClosures.revision, revision))) : [];
    const closureEvidence = closure?.photo ? await readPhotos(id, [closure.photo], `closure/${revision}`) : undefined;
    if (request.query.purpose) {
      const [employee] = operational ? [operational.member] : await db.select({ authUserId: companyUsers.authUserId })
        .from(companyUsers).where(and(eq(companyUsers.companyId, access.company.id), eq(companyUsers.id, employeeId)));
      await db.insert(audit).values({
        event: "daily_permit." + request.query.purpose + "_requested", actor: employee?.authUserId ?? employeeId, target: id,
        occurredAt: access.now, detail: { revision: String(revision) },
      });
    }
    const decisionHistory = decisions.map((decision, index) => ({
      stage: decision.stage,
      action: decision.action,
      actorName: decision.detail.actorName,
      roleName: decision.detail.roleName,
      reason: decision.detail.reason,
      statement: decision.detail.statement,
      decidedAt: decision.decidedAt.toISOString(),
      photos: decisionEvidence[index]!.photos,
      photoUnavailable: decisionEvidence[index]!.unavailable,
    }));
    return {
      ...present(row, number, access.now),
      vehicle: current && row.snapshot.content.externalVehicleRequired ? await linkedVehicleForWork(db, id, revision) : undefined,
      vehicleWorkBlocked,
      employeeId,
      isCurrentRevision: current,
      canClose: !!operational && current && !vehicleWorkBlocked && canCloseStatus(row.status)
        && requesterId === employeeId && requesterCanRead(scoped),
      closure: closure ? {
        actorName: closure.actorName, closedAt: closure.closedAt.toISOString(),
        photo: closureEvidence?.photos[0], photoUnavailable: closureEvidence?.unavailable ?? false,
      } : undefined,
      submittedAt: row.submittedAt.toISOString(),
      actions: operational ? availableActions(row, operational, scoped).filter((action) =>
        action !== "approve" || (!requesterEvidence.unavailable && !coverageNeeded)
      ) : [],
      interventionActions: operational && current && interventionGrant(grants, row.areaId, plantId)
        ? interventionActions(row.status) : [],
      coverageNeeded,
      evidenceUnavailable: requesterEvidence.unavailable || decisionEvidence.some((entry) => entry.unavailable),
      requesterActions: operational && current && requesterId === employeeId ? requesterActions(row.status, scoped) : [],
      requesterHistory: decisionHistory.flatMap(({ stage, action, actorName, decidedAt, reason }) =>
        (stage === "requester_recall" && action === "recall") || (stage === "requester_cancel" && action === "cancel")
          ? [{ action, actorName, decidedAt, reason }] : []),
      canEditReturned: !!operational && current && editableSubmissionStatuses.some(status => status === row.status) &&
        requesterId === employeeId && requesterCanEdit(draftGrants),
      history: revisions.filter(({ entry, plantId }) => !operational ||
        canRead(entry, requesterId, plantId, operational, grants, released.has(entry.revision), requesterCancellations.has(entry.revision))).map(({ entry }) => ({
        revision: entry.revision,
        status: entry.status,
        submittedAt: entry.submittedAt.toISOString(),
      })),
      snapshot: {
        ...row.snapshot,
        catalog: {
          ...row.snapshot.catalog,
          base: { ...row.snapshot.catalog.base, checks: row.snapshot.catalog.base.checks.filter(({ id }) => id !== "gen_hazard_briefing") },
        },
        content: {
          ...row.snapshot.content,
          photos: requesterEvidence.photos,
          answers: row.snapshot.content.answers.filter(({ id }) => id !== "gen_hazard_briefing"),
          workers: row.snapshot.content.workers.map((worker) =>
            participant ? worker : { ...worker, insurer: "", policy: "", expiry: "" }
          ),
        },
      },
      decisions: decisionHistory.flatMap(({ stage, action, ...entry }) =>
        (stage === "area_owner" || stage === "safety") && (action === "approve" || action === "return" || action === "reject")
          ? [{ ...entry, stage, action }] : []),
      interventions: decisionHistory.flatMap(({ stage, action, ...entry }) =>
        (stage === "hold" || stage === "intervention") && (action === "hold" || action === "reject" || action === "cancel")
          ? [{ ...entry, action }] : []),
    };
  }, { isolationLevel: "repeatable read" }));

  routes.post("/api/daily-permits/:id/:revision/requester-action", {
    schema: {
      operationId: "actOnDailyRequest", params: permitParams,
      body: Type.Object({
        action: requesterAction, operationId: uuidSchema, reason: Type.String({ maxLength: 1500 }),
      }, { additionalProperties: false }),
      response: { 200: Type.Object({ status: statusSchema }), ...failure },
    },
  }, (request) => db.transaction(async (tx) => {
    await lockInstallation(tx);
    const access = await authorize(tx, request);
    const { id } = request.params;
    const revision = Number(request.params.revision);
    const { action, operationId } = request.body;
    const reason = request.body.reason.trim();
    const [draft] = await tx.select().from(dailyDrafts).where(and(
      eq(dailyDrafts.id, id), eq(dailyDrafts.requesterId, access.member.id),
    ));
    if (!draft) throw unavailable();
    const [row] = await tx.select().from(dailyPermitRevisions).where(revisionScope(id, revision));
    if (!row) throw unavailable();
    const grants = grantsFor(await activePermitGrants(tx, access, access.member.id), row.areaId);
    const grant = grants.find(({ role }) => role.permissions.includes("permit.submit"));
    if (!grant) throw unavailable();
    const stage = action === "recall" ? "requester_recall" : "requester_cancel";
    const status: PermitStatus = action === "recall" ? "recalled" : "cancelled";
    const digest = createHash("sha256").update(JSON.stringify({ action, reason })).digest("hex");
    const [prior] = await tx.select().from(dailyPermitDecisions).where(eq(dailyPermitDecisions.operationId, operationId));
    if (prior?.permitId === id && prior.revision === revision && prior.actorId === access.member.id &&
        prior.stage === stage && prior.detail.digest === digest) return { status };
    const current = await latestSubmission(tx, id);
    if (prior || current?.revision !== revision || !requesterActions(row.status, grants).includes(action))
      throw new Problem(409, "STALE_REQUEST", "The permit changed. Reopen it to see the available actions.");
    if (action === "cancel" && !reason)
      throw new Problem(400, "CANCELLATION_REASON", "Enter a reason for cancelling the permit.");
    await tx.insert(dailyPermitDecisions).values({
      operationId, permitId: id, revision, stage, action, actorId: access.member.id, decidedAt: access.now,
      detail: {
        actorName: access.member.name, grantId: grant.assignment.id, roleId: grant.role.id, roleName: grant.role.name,
        reason, statement: action === "recall" ? "Recalled by the requester." : "Cancelled by the requester.",
        photos: [], digest,
      },
    });
    await tx.update(dailyPermitRevisions).set({ status, updatedAt: access.now }).where(revisionScope(id, revision));
    await tx.insert(audit).values({
      event: "daily_permit.requester_" + status, actor: access.member.authUserId ?? access.member.id,
      target: id, occurredAt: access.now, detail: { revision: String(revision), reason, from: row.status },
    });
    return { status };
  }));

  routes.post("/api/daily-permits/:id/:revision/intervention", {
    bodyLimit: 1550000,
    schema: {
      operationId: "interveneDailyPermit",
      params: permitParams,
      body: Type.Object({
        operationId: uuidSchema, action: interventionAction,
        reason: Type.Optional(Type.String({ maxLength: 3000 })), photo: Type.Optional(photoSchema),
      }, { additionalProperties: false }),
      response: { 200: Type.Object({ status: statusSchema }), ...failure },
    },
  }, (request) => db.transaction(async (tx) => {
    await lockInstallation(tx);
    const access = await authorize(tx, request);
    const { id } = request.params;
    const revision = Number(request.params.revision);
    const { action, operationId, photo } = request.body;
    const reason = request.body.reason?.trim() ?? "";
    const row = await latestSubmission(tx, id);
    if (!row || row.revision !== revision) throw unavailable();
    const [area] = await tx.select({ plantId: permitAreas.plantId }).from(permitAreas)
      .innerJoin(organizationUnits, eq(organizationUnits.id, permitAreas.plantId))
      .where(and(eq(permitAreas.id, row.areaId), eq(organizationUnits.companyId, access.company.id)));
    if (!area) throw unavailable();
    const grants = await activePermitGrants(tx, access, access.member.id);
    const grant = interventionGrant(grants, row.areaId, area.plantId);
    if (!grant) throw new Problem(403, "INTERVENTION_REQUIRED", "An active intervention assignment is required for this permit");

    const digest = createHash("sha256").update(JSON.stringify({ action, reason, photo })).digest("hex");
    const stage = action === "hold" ? "hold" : "intervention";
    const status: PermitStatus = action === "hold" ? "held" : action === "reject" ? "revoked" : "cancelled";
    const [prior] = await tx.select().from(dailyPermitDecisions).where(eq(dailyPermitDecisions.operationId, operationId));
    if (prior?.permitId === id && prior.revision === revision && prior.stage === stage &&
        prior.actorId === access.member.id && prior.detail.digest === digest) return { status: row.status };
    if (prior || !interventionActions(row.status).includes(action))
      throw new Problem(409, "STALE_INTERVENTION", "This permit changed. Reopen it before recording an intervention.");
    if (action === "hold" && photo)
      throw new Problem(400, "INTERVENTION_PHOTO", "Attach the issue photo with the rejection or cancellation.");
    if (action !== "hold" && (!reason || !photo))
      throw new Problem(400, "INTERVENTION_EVIDENCE", "Enter a reason and capture a photo of the issue.");
    if (photo) {
      const stored = storedPrefix + createHash("sha256").update(Buffer.from(photo, "base64")).digest("hex");
      const approvalPhotos = await tx.select({ detail: dailyPermitDecisions.detail }).from(dailyPermitDecisions)
        .where(and(eq(dailyPermitDecisions.permitId, id), eq(dailyPermitDecisions.revision, revision),
          eq(dailyPermitDecisions.stage, "safety"), eq(dailyPermitDecisions.action, "approve")));
      if (row.snapshot.content.photos?.includes(stored) || approvalPhotos.some(({ detail }) => detail.photos.includes(stored)))
        throw new Problem(400, "FRESH_INTERVENTION_PHOTO", "Capture a new photo of the issue.");
    }
    const photos = photo ? [await storePhoto(id, photo, `intervention/${revision}`)] : [];
    const signingAccess = await authorize(tx, request);
    const signingGrant = interventionGrant(await activePermitGrants(tx, signingAccess, signingAccess.member.id),
      row.areaId, grant.plantId);
    if (!signingGrant) throw new Problem(403, "INTERVENTION_REQUIRED", "An active intervention assignment is required for this permit");
    await tx.insert(dailyPermitDecisions).values({
      operationId, permitId: id, revision, stage, action, actorId: signingAccess.member.id, decidedAt: signingAccess.now,
      detail: {
        actorName: signingAccess.member.name, grantId: signingGrant.assignment.id,
        roleId: signingGrant.role.id, roleName: signingGrant.role.name, reason, photos, digest,
        statement: action === "hold" ? "Work authority placed on hold."
          : action === "reject" ? "Permit rejected after issue." : "Permit cancelled after issue.",
      },
    });
    await tx.update(dailyPermitRevisions).set({ status, updatedAt: signingAccess.now }).where(revisionScope(id, revision));
    await notifyDaily(tx, signingAccess, row, status, operationId);
    await tx.insert(audit).values({
      event: `daily_permit.${status}`, actor: signingAccess.member.authUserId!, target: id, occurredAt: signingAccess.now,
      detail: { revision: String(revision), plantId: grant.plantId, areaId: row.areaId, stage, action,
        reason, grantId: signingGrant.assignment.id, roleId: signingGrant.role.id },
    });
    return { status };
  }));

  routes.post("/api/daily-permits/:id/:revision/decision", {
    bodyLimit: 4800000,
    schema: {
      operationId: "decideDailyPermit",
      params: permitParams,
      body: decisionBody,
      response: { 200: Type.Object({ status: statusSchema }), ...failure },
    },
  }, async (request) => db.transaction(async (tx) => {
    await lockInstallation(tx);
    const access = await authorize(tx, request);
    const { id } = request.params;
    const revision = Number(request.params.revision);
    const { stage, action, operationId, photos } = request.body;
    const reason = request.body.reason.trim();
    const [row] = await tx.select().from(dailyPermitRevisions).where(revisionScope(id, revision));
    if (!row) throw unavailable();
    const grants = grantsFor(await activePermitGrants(tx, access, access.member.id), row.areaId);
    if (!stageGrant(row, stage, action, access, grants)) throw notAssigned();
    const digest = createHash("sha256").update(JSON.stringify({ stage, action, reason, photos })).digest("hex");
    const [prior] = await tx.select().from(dailyPermitDecisions).where(eq(dailyPermitDecisions.operationId, operationId));
    const status = nextStatus(stage, action);
    if (prior?.permitId === id && prior.revision === revision && prior.actorId === access.member.id && prior.detail.digest === digest)
      return { status };
    if (prior || row.status !== stage)
      throw new Problem(409, "STALE_DECISION", "This revision or approval stage changed. Reopen the permit before deciding.");
    if (!approvalProfileEnabled() && action === "approve")
      throw new Problem(409, "PROFILE_REQUIRED", "The Daily Work Permit approval profile is disabled");
    if (action !== "approve" && !reason)
      throw new Problem(400, "DECISION_REASON", "Enter a reason for the decision");
    const safetyApproval = stage === "safety" && action === "approve";
    if (safetyApproval !== (photos.length > 0))
      throw new Problem(400, "APPROVAL_PHOTO", safetyApproval ? "Capture at least one Safety approval photo" : "Photos are required at Safety approval only");
    const originalPhotos = new Set(row.snapshot.content.photos);
    if (safetyApproval && photos.some((photo) => originalPhotos.has(
      storedPrefix + createHash("sha256").update(Buffer.from(photo, "base64")).digest("hex")
    ))) {
      throw new Problem(400, "FRESH_SAFETY_PHOTO", "Capture a new worksite photo for Safety approval");
    }
    if (action === "approve") await checkApprovalPrerequisites(tx, row, access);
    const savedPhotos = await Promise.all(photos.map((photo) => storePhoto(id, photo, `safety/${revision}`)));
    const signingAccess = await authorize(tx, request);
    const signingGrants = grantsFor(await activePermitGrants(tx, signingAccess, signingAccess.member.id), row.areaId);
    const grant = stageGrant(row, stage, action, signingAccess, signingGrants);
    if (!grant) throw notAssigned();
    if (action === "approve" && row.finishesAt <= signingAccess.now)
      throw new Problem(409, "WINDOW_ELAPSED", "The requested work window has elapsed. Return the permit for changes.");
    if (action === "approve") {
      checkLicensedWindow(row, signingAccess);
      if (stage === "area_owner" && await approvalCoverageNeeded(tx, row, signingAccess))
        throw new Problem(409, "APPROVAL_COVERAGE_CHANGED", "The assigned Safety reviewer needs current approval coverage before handoff");
    }
    const signoff = statement(stage, action);
    const safetyGrant = stage === "safety" ? signingGrants.find((entry) =>
      entry.role.permissions.includes("permit.safety_approve")
    ) : undefined;
    await tx.insert(dailyPermitDecisions).values({
      operationId, permitId: id, revision, stage, action, actorId: access.member.id, decidedAt: signingAccess.now,
      detail: {
        actorName: signingAccess.member.name,
        grantId: grant.assignment.id,
        roleId: grant.role.id,
        roleName: grant.role.name,
        safetyGrantId: safetyGrant?.assignment.id,
        reason, statement: signoff, photos: savedPhotos, digest,
      },
    });
    await tx.update(dailyPermitRevisions).set({ status, updatedAt: signingAccess.now }).where(revisionScope(id, revision));
    await notifyDaily(tx, signingAccess, row, status, operationId);
    await tx.insert(audit).values({
      event: `daily_permit.${status === "safety" ? "area_owner_approved" : status}`,
      actor: access.member.authUserId!,
      target: id,
      occurredAt: signingAccess.now,
      detail: { areaId: row.areaId, revision: String(revision), stage, action, reason, roleId: grant.role.id, grantId: grant.assignment.id },
    });
    return { status };
  }));
  routes.post("/api/daily-permits/:id/:revision/close", {
    bodyLimit: 1550000,
    schema: {
      operationId: "closeDailyPermit", params: permitParams,
      body: Type.Object({ operationId: uuidSchema, photo: Type.Optional(photoSchema) }, { additionalProperties: false }),
      response: { 200: Type.Object({ closedAt: Type.String(), actorName: Type.String() }), ...failure },
    },
  }, async (request) => db.transaction(async (tx) => {
    await lockInstallation(tx);
    const access = await authorize(tx, request);
    const { id } = request.params;
    const revision = Number(request.params.revision);
    const { operationId, photo } = request.body;
    const [draft] = await tx.select({ requesterId: dailyDrafts.requesterId }).from(dailyDrafts)
      .innerJoin(companyUsers, eq(dailyDrafts.requesterId, companyUsers.id))
      .where(and(eq(dailyDrafts.id, id), eq(companyUsers.companyId, access.company.id)));
    if (!draft) throw unavailable();
    if (draft.requesterId !== access.member.id)
      throw new Problem(403, "REQUESTER_REQUIRED", "Only the original requester can close this permit");
    const latest = await latestSubmission(tx, id);
    if (!latest || latest.revision !== revision)
      throw new Problem(409, "PERMIT_REVISION_CHANGED", "Open the current permit revision before closing it");
    const { areaId } = latest;
    const { requesterId } = draft;
    async function checkAccess(actor: PermitAccess) {
      const grants = grantsFor(await activePermitGrants(tx, actor, actor.member.id), areaId);
      if (actor.member.id !== requesterId || !requesterCanRead(grants))
        throw new Problem(403, "REQUESTER_REQUIRED", "Closing requires current access to the permit area");
    }
    await checkAccess(access);
    const digest = createHash("sha256").update(photo ?? "").digest("hex");
    const [prior] = await tx.select().from(dailyPermitClosures).where(eq(dailyPermitClosures.operationId, operationId));
    if (prior?.permitId === id && prior.revision === revision && prior.actorId === access.member.id && prior.digest === digest)
      return { closedAt: prior.closedAt.toISOString(), actorName: prior.actorName };
    if (prior || !canCloseStatus(latest.status))
      throw new Problem(409, "PERMIT_NOT_OPEN", "Only an issued permit awaiting closure can be closed");
    const blocked = await tx.execute<{ blocked: boolean }>(sql`select ${vehicleWorkIsBlocked(tx, id, revision)} as blocked`);
    if (blocked.rows[0]?.blocked)
      throw new Problem(409, "VEHICLE_WORK_BLOCKED", "The linked vehicle intervention has put this work on hold.");
    const storedPhoto = photo ? await storePhoto(id, photo, `closure/${revision}`) : null;
    const closingAccess = await authorize(tx, request);
    await checkAccess(closingAccess);
    await tx.insert(dailyPermitClosures).values({
      permitId: id, revision, operationId, actorId: closingAccess.member.id, actorName: closingAccess.member.name,
      closedAt: closingAccess.now, photo: storedPhoto, digest,
    });
    await tx.update(dailyPermitRevisions).set({ status: "closed", updatedAt: closingAccess.now }).where(revisionScope(id, revision));
    await notifyDaily(tx, closingAccess, latest, "closed", operationId);
    await tx.insert(audit).values({
      event: "daily_permit.closed", target: id, actor: closingAccess.member.authUserId!, occurredAt: closingAccess.now,
      detail: { areaId: latest.areaId, revision: String(revision), operationId, ...(storedPhoto && { photo: storedPhoto }) },
    });
    return { closedAt: closingAccess.now.toISOString(), actorName: closingAccess.member.name };
  }));

}
