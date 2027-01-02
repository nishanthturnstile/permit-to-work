import { and, desc, eq, exists, gt, inArray, isNull, lte, notExists, or, sql } from "drizzle-orm";
import { Type, type Static } from "typebox";
import type { FastifyInstance } from "fastify";
import type { TypeBoxTypeProvider } from "@fastify/type-provider-typebox";
import { activePermitGrants, approvalCoverage, approvalCoverageKey, closablePermitStatuses, hasPermitPermission, interventionCoverage, issuedPermitStatuses,
  missingApprovalCoverage, requesterCanEdit, requesterCanRead, type AuthorizePermitAccess, type PermitAccess } from "./daily-permit-access.js";
import { permitNumber, scopedPermits, scopedRequestDrafts, requesterAction } from "./daily-permit-list.js";
import { approvalProfileEnabled, canRead, latestSubmission, type PermitStatus } from "./daily-approvals.js";
import type { Database, Reader, Transaction } from "./db/database.js";
import { companyUsers, dailyNotifications as notices, dailyDrafts, dailyPermitDecisions, dailyPermitRevisions as revisions, dailyPermitNumbers, permitAreas } from "./db/schema.js";
import { uuidSchema } from "./license.js";
import { Problem, problemResponse } from "./problems.js";
import { vehicleWorkIsBlocked } from "./vehicle-work-interruption.js";
import { registerPhoneAlerts } from "./phone-alerts.js";
import { resolveVehicleNotice, vehicleInbox, type VehicleKind } from "./vehicle-notifications.js";

type DailyKind = Exclude<PermitStatus, "legacy_hold" | "recalled"> | "closure";
export type NoticeKind = DailyKind | VehicleKind;
type Grants = Awaited<ReturnType<typeof activePermitGrants>>;
type Revision = typeof revisions.$inferSelect;
type Event = Pick<Revision, "permitId" | "revision" | "areaId" | "ownerId" | "safetyId" | "finishesAt">;

// Each installation has one company. Commit recipients and scheduled cutoffs alongside the decision.
export async function notifyDaily(tx: Transaction, access: PermitAccess, row: Event, kind: DailyKind, eventId: string) {
  const recipients = new Map<string, boolean>();
  const { permitId, revision, areaId } = row;
  const entries: (typeof notices.$inferInsert)[] = [];
  if (kind === "area_owner") recipients.set(row.ownerId, true);
  else if (kind === "safety") recipients.set(row.safetyId, true);
  else {
    const [draft] = await tx.select({ requester: dailyDrafts.requesterId, plantId: permitAreas.plantId })
      .from(dailyDrafts).innerJoin(permitAreas, eq(permitAreas.id, areaId)).where(eq(dailyDrafts.id, permitId));
    if (!draft) throw new Error("Missing permit requester");
    if (kind === "approved" || kind === "held" || kind === "revoked" || kind === "cancelled") {
      const all = await activePermitGrants(tx, access);
      const coverage = approvalCoverage(all);
      const officers = interventionCoverage(all);
      const responders = new Set([
        ...officers.area.filter(g => g.assignment.areaId === areaId),
        ...officers.plant.filter(g => g.plantId === draft.plantId),
      ].map(g => g.employee.id));
      if (kind === "approved") {
        for (const { employee, assignment, role } of all) {
          if (assignment.areaId !== areaId || !coverage.safety.has(approvalCoverageKey(areaId, employee.id))) continue;
          if (employee.id === row.safetyId || responders.has(employee.id) || role.permissions.includes("permit.view"))
            recipients.set(employee.id, false);
        }
        entries.push({ employeeId: draft.requester, permitId, revision, eventId, kind: "closure", dueAt: row.finishesAt, push: true });
      } else {
        for (const officer of responders) recipients.set(officer, true);
      }
    }
    recipients.set(draft.requester, kind !== "closed");
  }
  for (const [employeeId, push] of recipients)
    entries.push({ employeeId, permitId, revision, kind, eventId, dueAt: access.now, push: push && employeeId !== access.member.id });
  await tx.insert(notices).values(entries).onConflictDoNothing();
}

const task = Type.Object({
  vehicle: Type.Optional(Type.Boolean()), permit: uuidSchema, revision: Type.Integer(), number: Type.String(), area: Type.String(),
  action: Type.String(), blocked: Type.Boolean(), requester: Type.Boolean(),
  cutoff: Type.Optional(Type.String()), zone: Type.String(),
});
type Task = Static<typeof task>;

function reviewState(row: Pick<Revision, "areaId" | "ownerId" | "safetyId" | "startsAt" | "finishesAt" | "status">,
  grants: Grants, coverage: ReturnType<typeof approvalCoverage>, access: PermitAccess) {
  const scoped = grants.filter(g => g.assignment.areaId === row.areaId);
  const reason = row.finishesAt <= access.now ? "Review window elapsed" :
    missingApprovalCoverage(row, coverage) ? "Approval coverage needed" :
    row.startsAt < access.licenseStarts || row.finishesAt > access.licenseEnds ? "Licensed work window unavailable" :
    !approvalProfileEnabled() ? "Approval unavailable" : undefined;
  const alternative = hasPermitPermission(scoped, "permit.review") || hasPermitPermission(scoped, "permit.reject");
  return { blocked: !!reason && !alternative, action: reason ? reason + (alternative ? " · Review options" : "") :
    row.status === "safety" ? "Safety review" : "Area Owner review" };
}

async function tasks(db: Reader, access: PermitAccess, grants: Grants) {
  const { scoped: work } = scopedPermits(db, access, "my-work", grants);
  const { scoped: own, areaIdsWith } = scopedPermits(db, access, "my-requests", grants);
  const drafts = scopedRequestDrafts(db, access, areaIdsWith);
  const reviews = await db.select({
    permit: work.permitId, revision: work.revision, number: work.number, area: work.area, areaId: work.areaId,
    ownerId: work.ownerId, safetyId: work.safetyId, status: work.status, startsAt: work.startsAt, finishesAt: work.finishesAt, zone: work.zone,
  }).from(work).orderBy(sql`${work.status} = 'held' desc`, work.finishesAt, desc(work.updatedAt), work.permitId);
  const coverage = approvalCoverage(reviews.length ? await activePermitGrants(db, access) : []);
  const items: Task[] = reviews.map(row => ({
    permit: row.permit, revision: row.revision, number: permitNumber(row.number), area: row.area, zone: row.zone, requester: false,
    ...(row.status === "held" ? { action: "Resolve hold", blocked: false } :
      { ...reviewState(row, grants, coverage, access), cutoff: row.finishesAt.toISOString() }),
  }));
  const blockedClosure = and(own.vehicleWorkBlocked, inArray(own.status, [...closablePermitStatuses]),
    or(eq(own.status, "legacy_hold"), lte(own.finishesAt, access.now)));
  const requests = await db.select({
    permit: own.permitId, revision: own.revision, number: own.number, area: own.area, zone: own.zone,
    returned: own.canEditReturned, finishesAt: own.finishesAt, blocked: own.vehicleWorkBlocked,
  }).from(own).where(or(requesterAction(own, access.now), blockedClosure))
    .orderBy(desc(own.canEditReturned), sql`case when not ${own.canEditReturned} then ${own.finishesAt} end`, desc(own.updatedAt), own.permitId);
  for (const row of requests) items.push({
    permit: row.permit, revision: row.revision, number: permitNumber(row.number), area: row.area,
    zone: row.zone, requester: true, blocked: !row.returned && row.blocked,
    action: row.returned ? "Edit and resubmit" : row.blocked ? "Closure blocked by linked vehicle hold" : "Close if work is complete",
  });
  // A requester can retain access to a moved draft without access to the submitted area.
  const moved = await db.select({ permit: drafts.id, area: drafts.area, zone: drafts.zone })
    .from(drafts).where(sql`${drafts.needsAction}`).orderBy(desc(drafts.updatedAt), drafts.id);
  for (const row of moved) items.push({ ...row, number: "Returned draft", revision: 0, action: "Edit and resubmit", requester: true, blocked: false });
  return items;
}

const update = Type.Object({
  id: uuidSchema, number: Type.String(), area: Type.String(), kind: Type.String(), seen: Type.Boolean(),
  at: Type.String(), zone: Type.String(),
});
const summary = Type.Object({
  employeeId: uuidSchema, total: Type.Integer(), unseen: Type.Boolean(), serverTime: Type.String(),
  nextCutoff: Type.Optional(Type.String()), tasks: Type.Array(task), updates: Type.Array(update),
  moreUpdates: Type.Boolean(), moreTasks: Type.Boolean(), publicKey: Type.Optional(Type.String()),
  reviews: Type.Integer(), requests: Type.Integer(), blocked: Type.Integer(),
  firstReview: Type.Optional(task), firstRequest: Type.Optional(task),
});

// Hand-offs live in the action list. Keep issuance visible after later decisions.
function visibleUpdates(db: Reader, access: PermitAccess, grants: Grants) {
  const id = access.member.id;
  const scoped = (eligible: (g: Grants) => boolean) => [...new Set(grants.map(g => g.assignment.areaId))]
    .filter(area => eligible(grants.filter(g => g.assignment.areaId === area)));
  const officers = interventionCoverage(grants);
  const responder = or(inArray(revisions.areaId, officers.area.map(g => g.assignment.areaId)),
    inArray(permitAreas.plantId, officers.plant.map(g => g.plantId)));
  const requester = and(eq(dailyDrafts.requesterId, id), inArray(revisions.areaId, scoped(requesterCanRead)));
  const safety = and(eq(notices.kind, "approved"),
    inArray(revisions.areaId, scoped(g => approvalCoverage(g).safety.has(approvalCoverageKey(g[0]!.assignment.areaId, id)))),
    or(eq(revisions.safetyId, id), responder, inArray(revisions.areaId, scoped(g => hasPermitPermission(g, "permit.view")))));
  return db.select({
    id: notices.id, number: dailyPermitNumbers.number, kind: notices.kind, seenAt: notices.seenAt, dueAt: notices.dueAt,
    orderAt: sql<string>`(extract(epoch from ${notices.dueAt}) * 1000000)::bigint::text`.as("due_order"),
    area: sql<string>`${revisions.snapshot}->>'areaName'`.as("area"), zone: sql<string>`${revisions.snapshot}->>'zone'`.as("zone"),
  }).from(notices)
    .innerJoin(revisions, and(eq(notices.permitId, revisions.permitId), eq(notices.revision, revisions.revision)))
    .innerJoin(dailyDrafts, eq(dailyDrafts.id, notices.permitId))
    .innerJoin(dailyPermitNumbers, eq(dailyPermitNumbers.permitId, notices.permitId))
    .innerJoin(permitAreas, eq(permitAreas.id, revisions.areaId))
    .where(and(eq(notices.employeeId, id), lte(notices.dueAt, access.now),
      or(sql`${revisions.status} = ${notices.kind}`,
        and(eq(notices.kind, "approved"), inArray(revisions.status, [...issuedPermitStatuses]))),
      or(and(inArray(notices.kind, ["rejected","approved","cancelled","revoked","closed"]), requester),
        and(eq(notices.kind, "held"), requester, sql`not (${responder})`),
        safety, and(inArray(notices.kind, ["cancelled","revoked"]), responder),
        and(eq(notices.kind, "returned"), requester, sql`not (${inArray(dailyDrafts.areaId, scoped(requesterCanEdit))})`,
          notExists(db.select({ id: revisions.permitId }).from(revisions).where(and(eq(revisions.permitId, notices.permitId),
            sql`${revisions.revision} > ${notices.revision}`))))))).as("visible_updates");
}

export async function resolveNotice(db: Reader, access: PermitAccess, id: string) {
  const [notice] = await db.select().from(notices).where(and(eq(notices.id, id),
    eq(notices.employeeId, access.member.id), lte(notices.dueAt, access.now)));
  if (!notice) return;
  if (!notice.permitId) return resolveVehicleNotice(db, access, notice);
  const row = await latestSubmission(db, notice.permitId);
  if (!row) return;
  const [draft] = await db.select({ requester: dailyDrafts.requesterId, plant: permitAreas.plantId, area: dailyDrafts.areaId,
    blocked: vehicleWorkIsBlocked(db, row.permitId, row.revision),
    ownerReleased: exists(db.select({ id: dailyPermitDecisions.operationId }).from(dailyPermitDecisions).where(and(
      eq(dailyPermitDecisions.permitId, row.permitId), eq(dailyPermitDecisions.revision, row.revision),
      eq(dailyPermitDecisions.stage, "area_owner"), eq(dailyPermitDecisions.action, "approve"),
    ))),
  }).from(dailyDrafts).innerJoin(permitAreas, eq(permitAreas.id, row.areaId))
    .innerJoin(companyUsers, eq(companyUsers.id, dailyDrafts.requesterId))
    .where(and(eq(dailyDrafts.id, row.permitId), eq(companyUsers.companyId, access.company.id)));
  if (!draft) return;
  const grants = await activePermitGrants(db, access, access.member.id);
  const requester = draft.requester === access.member.id;
  const scoped = grants.filter(g => g.assignment.areaId === row.areaId);
  const requesterAccess = requester && requesterCanRead(scoped);
  const canEditDraft = requester && (row.status === "returned" || row.status === "recalled") &&
    requesterCanEdit(grants.filter(g => g.assignment.areaId === draft.area));
  const canReadRecord = canRead(row, draft.requester, draft.plant, access, grants, draft.ownerReleased === true);
  if (!canReadRecord && !canEditDraft) return;
  const expected = notice.kind === "closure" ? "approved" : notice.kind;
  const current = row.revision === notice.revision && row.status === expected;
  let actionable = current;
  if (current && (expected === "area_owner" || expected === "safety")) {
    const assigned = access.member.id === (expected === "area_owner" ? row.ownerId : row.safetyId);
    const canDecide = ["permit.approve", "permit.review", "permit.reject"].some(permission => hasPermitPermission(scoped, permission));
    actionable = assigned && canDecide && (expected !== "safety" || hasPermitPermission(scoped, "permit.safety_approve")) &&
      !reviewState(row, grants, approvalCoverage(await activePermitGrants(db, access)), access).blocked;
  }
  if (notice.kind === "closure") actionable &&= requesterAccess && !draft.blocked && row.finishesAt.getTime() === notice.dueAt.getTime();
  if (notice.kind === "returned") actionable &&= canEditDraft;
  if (notice.kind === "approved") actionable &&= requesterAccess && !draft.blocked;
  if (notice.kind === "rejected") actionable &&= requesterAccess;
  if (["held","cancelled","revoked"].includes(notice.kind)) {
    const coverage = interventionCoverage(grants);
    actionable &&= requesterAccess || coverage.area.some(g => g.assignment.areaId === row.areaId) || coverage.plant.some(g => g.plantId === draft.plant);
  }
  return { permit: row.permitId, revision: canReadRecord ? row.revision : 0, requester, current, actionable, notice };
}

export function registerNotifications(app: FastifyInstance, db: Database, authorize: AuthorizePermitAccess) {
  const routes = app.withTypeProvider<TypeBoxTypeProvider>();
  const errors = { 400: problemResponse, 401: problemResponse, 403: problemResponse, 404: problemResponse, 409: problemResponse, 429: problemResponse, 503: problemResponse };
  const query = Type.Object({ pages: Type.Optional(Type.String({ pattern: "^[1-9][0-9]{0,3}$" })) });
  routes.get("/api/notifications", { schema: { operationId: "readNotifications", querystring: query, response: { 200: summary, ...errors } } },
    request => db.transaction(async tx => {
      const access = await authorize(tx, request);
      const grants = await activePermitGrants(tx, access, access.member.id);
      const actions = await tasks(tx, access, grants);
      const limit = Number(request.query.pages ?? 0) * 10;
      const vehicle = await vehicleInbox(tx, access, grants, limit);
      actions.unshift(...vehicle.tasks);
      const updates = visibleUpdates(tx, access, grants);
      const [unread] = await tx.select({ id: updates.id }).from(updates).where(isNull(updates.seenAt)).limit(1);
      const dailyRows = limit ? await tx.select().from(updates).orderBy(desc(updates.dueAt), updates.id).limit(limit + 1) : [];
      const rows = [...dailyRows.map(row => ({ ...row, number: permitNumber(row.number) })), ...vehicle.updates]
        .map(row => ({ ...row, orderAt: BigInt(row.orderAt) }))
        .sort((a,b) => a.orderAt > b.orderAt ? -1 : a.orderAt < b.orderAt ? 1 : a.id.localeCompare(b.id));
      const { scoped } = scopedPermits(tx, access, "my-requests", grants);
      const [closing] = await tx.select({ at: scoped.finishesAt }).from(scoped)
        .where(and(inArray(scoped.status, [...closablePermitStatuses]), gt(scoped.finishesAt, access.now))).orderBy(scoped.finishesAt).limit(1);
      const next = [...actions.flatMap(a => a.cutoff && Date.parse(a.cutoff) > access.now.getTime() ? [a.cutoff] : []),
        ...vehicle.cutoffs.filter(t => Date.parse(t) > access.now.getTime()), ...(closing ? [closing.at.toISOString()] : [])].sort()[0];
      const open = actions.filter(a => !a.blocked);
      const reviews = open.filter(a => !a.vehicle && !a.requester && a.cutoff);
      const requests = open.filter(a => a.requester);
      return {
        employeeId: access.member.id, total: open.length,
        reviews: reviews.length, requests: requests.length, blocked: actions.length - open.length,
        firstReview: limit ? reviews[0] : undefined, firstRequest: limit ? requests[0] : undefined,
        unseen: !!unread || vehicle.unseen, serverTime: access.now.toISOString(), nextCutoff: next,
        tasks: actions.sort((a,b) => Number(a.blocked) - Number(b.blocked) ||
          Number(!!a.cutoff || a.requester) - Number(!!b.cutoff || b.requester) ||
          (a.cutoff ?? "").localeCompare(b.cutoff ?? "")).slice(0, limit),
        moreTasks: actions.length > limit, moreUpdates: rows.length > limit,
        updates: rows.slice(0, limit).map(row => ({ id: row.id, number: row.number,
          kind: row.kind, area: row.area, zone: row.zone, seen: !!row.seenAt, at: row.dueAt.toISOString() })),
        publicKey: process.env.PTW_PUSH_PUBLIC_KEY || undefined,
      };
    }, { isolationLevel: "repeatable read" }));
  routes.post("/api/notifications/:id/open", { schema: {
    operationId: "openNotification", params: Type.Object({ id: uuidSchema }),
    response: { 200: Type.Object({ employeeId: uuidSchema, vehicle: Type.Optional(Type.Boolean()), permit: uuidSchema, revision: Type.Integer(),
      requester: Type.Boolean(), current: Type.Boolean() }), ...errors },
  } }, request => db.transaction(async tx => {
    const access = await authorize(tx, request);
    const target = await resolveNotice(tx, access, request.params.id);
    if (!target) throw new Problem(404, "NOTICE_UNAVAILABLE", "This notification is unavailable");
    await tx.update(notices).set({ seenAt: access.now }).where(and(eq(notices.id, target.notice.id), isNull(notices.seenAt)));
    return { employeeId: access.member.id, permit: target.permit, revision: target.revision,
      vehicle: "vehicle" in target && target.vehicle === true || undefined, requester: target.requester, current: target.current };
  }));
  registerPhoneAlerts(app, db, authorize);
}
