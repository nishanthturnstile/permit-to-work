import { and, asc, count, desc, eq, exists, getTableColumns, inArray, isNull, lte, notInArray, or, sql } from "drizzle-orm";
import { Type, type Static } from "typebox";
import { activePermitGrants, approvalCoverage, approvalPermissions, closablePermitStatuses, hasPermitPermission, missingApprovalCoverage, requesterCanEdit, requesterCanRead,
  type CompanyPermitAccess, type PermitAccess } from "./daily-permit-access.js";
import type { Database, Reader } from "./db/database.js";
import { dailyDrafts, dailyPermitDecisions, dailyPermitNumbers, dailyPermitRevisions, organizationUnits, permitAreas } from "./db/schema.js";
import { uuidSchema } from "./license.js";
import { Problem } from "./problems.js";

export const approvalStage = Type.Union([Type.Literal("area_owner"), Type.Literal("safety")]);
export const permitStatus = Type.Union([
  ...approvalStage.anyOf, Type.Literal("returned"), Type.Literal("rejected"), Type.Literal("approved"),
  Type.Literal("legacy_hold"), Type.Literal("closed"),
]);
const reviewDecision = Type.Object({
  action: Type.Union([Type.Literal("approve"), Type.Literal("return"), Type.Literal("reject")]),
  at: Type.String(),
});
export const permitSummary = Type.Object({
  id: uuidSchema,
  revision: Type.Integer({ minimum: 1 }),
  number: Type.String(),
  status: permitStatus,
  description: Type.String(),
  area: Type.String(),
  plant: Type.String(),
  unit: Type.String(),
  spot: Type.String(),
  contractor: Type.String(),
  start: Type.String(),
  finish: Type.String(),
  zone: Type.String(),
  updatedAt: Type.String(),
  serverTime: Type.String(),
  finishesAt: Type.String(),
  windowElapsed: Type.Boolean(),
  coverageNeeded: Type.Optional(approvalStage),
  canEditReturned: Type.Optional(Type.Boolean()),
  canClose: Type.Optional(Type.Boolean()),
  approvalsComplete: Type.Optional(Type.Boolean()),
  reviewDecision: Type.Optional(reviewDecision),
});

const pageParameter = Type.Optional(Type.String({ pattern: "^[1-9][0-9]{0,5}$" }));
const pageSize = 25;
const workPageSize = 8;
const closedStatuses: Static<typeof permitStatus>[] = ["closed", "rejected"];

const queue = Type.Union([
  Type.Literal("my-requests"), Type.Literal("my-work"), Type.Literal("register"), Type.Literal("company-register"),
]);
export const permitListQuery = Type.Object({
  queue,
  q: Type.Optional(Type.String({ maxLength: 160 })),
  plantId: Type.Optional(uuidSchema),
  areaId: Type.Optional(uuidSchema),
  status: Type.Optional(Type.Union([
    ...permitStatus.anyOf, Type.Literal("open"), Type.Literal("issued"), Type.Literal("elapsed"), Type.Literal("pending"),
  ])),
  contractor: Type.Optional(Type.String({ maxLength: 160 })),
  from: Type.Optional(Type.String({ format: "date" })),
  through: Type.Optional(Type.String({ format: "date" })),
  page: pageParameter,
  reviewView: Type.Optional(Type.Literal("reviewed")),
  reviewPage: pageParameter,
  requestGroup: Type.Optional(Type.Union([Type.Literal("action"), Type.Literal("progress"), Type.Literal("history")])),
});

const choice = Type.Object({ id: uuidSchema, name: Type.String() });
export const permitList = Type.Object({
  employeeId: uuidSchema,
  permits: Type.Array(permitSummary),
  hasMore: Type.Boolean(),
  total: Type.Optional(Type.Integer({ minimum: 0 })),
  page: Type.Optional(Type.Integer({ minimum: 1 })),
  pageSize: Type.Optional(Type.Integer({ minimum: 1 })),
  plants: Type.Array(choice),
  areas: Type.Array(Type.Object({ ...choice.properties, plantId: uuidSchema })),
  reviewHistory: Type.Optional(Type.Object({
    page: Type.Integer({ minimum: 1 }), total: Type.Integer({ minimum: 0 }), permits: Type.Array(permitSummary), hasMore: Type.Boolean(),
  })),
  activity: Type.Optional(Type.Object({
    pending: Type.Integer(),
    issued: Type.Integer(),
    closed: Type.Integer(),
    rejected: Type.Integer(),
  })),
});

export const requestInboxQuery = Type.Object({
  action: pageParameter,
  progress: pageParameter,
  history: pageParameter,
});

const inboxDraft = Type.Object({
  id: uuidSchema,
  areaId: uuidSchema,
  description: Type.String(),
  plant: Type.String(),
  area: Type.String(),
  zone: Type.String(),
  updated: Type.String(),
  returned: Type.Boolean(),
});
const inboxPage = {
  page: Type.Integer({ minimum: 1 }),
  total: Type.Integer({ minimum: 0 }),
  hasMore: Type.Boolean(),
};
const permitPage = Type.Object({ ...inboxPage, permits: Type.Array(permitSummary) });
export const requestInbox = Type.Object({
  employeeId: uuidSchema,
  serverTime: Type.String(),
  action: Type.Object({
    ...inboxPage,
    records: Type.Array(Type.Union([
      Type.Object({ kind: Type.Literal("permit"), permit: permitSummary }),
      Type.Object({ kind: Type.Literal("draft"), draft: inboxDraft }),
    ])),
  }),
  progress: permitPage,
  history: permitPage,
  drafts: Type.Array(inboxDraft),
});

export function permitNumber(number: number) {
  return "DWP-" + String(number).padStart(6, "0");
}

type ListQuery = Static<typeof permitListQuery>;
type Grants = Awaited<ReturnType<typeof activePermitGrants>>;

function scopedPermits(db: Reader, viewer: PermitAccess | CompanyPermitAccess, queue: ListQuery["queue"], grants: Grants, reviewed = false) {
  const employeeId = "member" in viewer ? viewer.member.id : viewer.employeeId;
  const byArea = new Map<string, Grants>();
  for (const grant of grants) {
    const areaId = grant.assignment.areaId;
    const scoped = byArea.get(areaId) ?? [];
    scoped.push(grant);
    byArea.set(areaId, scoped);
  }
  const areaIdsWith = (eligible: (scoped: Grants) => boolean) =>
    [...byArea].filter(([, scoped]) => eligible(scoped)).map(([id]) => id);
  const canDecide = (scoped: Grants) =>
    Object.values(approvalPermissions).some((permission) => hasPermitPermission(scoped, permission));
  const ownerAreas = areaIdsWith(canDecide);
  const safetyAreas = areaIdsWith((scoped) => canDecide(scoped) && hasPermitPermission(scoped, "permit.safety_approve"));
  const ownDecision = and(
    eq(dailyPermitDecisions.permitId, dailyPermitRevisions.permitId),
    eq(dailyPermitDecisions.revision, dailyPermitRevisions.revision),
    eq(dailyPermitDecisions.actorId, employeeId),
    or(
      and(eq(dailyPermitDecisions.stage, "area_owner"), eq(dailyPermitRevisions.ownerId, employeeId), inArray(dailyPermitRevisions.areaId, ownerAreas)),
      and(eq(dailyPermitDecisions.stage, "safety"), eq(dailyPermitRevisions.safetyId, employeeId), inArray(dailyPermitRevisions.areaId, safetyAreas)),
    ),
  );
  const decisions = db.select({ decision: sql`jsonb_build_object(
    'action', ${dailyPermitDecisions.action}, 'at', ${dailyPermitDecisions.decidedAt}
  )` }).from(dailyPermitDecisions).where(ownDecision);
  const latest = db.selectDistinctOn([dailyPermitRevisions.permitId], {
    ...getTableColumns(dailyPermitRevisions),
    reviewDecision: (reviewed
      ? sql<Static<typeof reviewDecision> | null>`(${decisions.orderBy(desc(dailyPermitDecisions.decidedAt)).limit(1)})`
      : sql<null>`null::jsonb`).as("review_decision"),
  }).from(dailyPermitRevisions)
    .where(reviewed ? exists(decisions) : undefined)
    .orderBy(dailyPermitRevisions.permitId, desc(dailyPermitRevisions.revision)).as("latest_permit");
  const scope = {
    "my-requests": and(eq(dailyDrafts.requesterId, employeeId), inArray(latest.areaId, areaIdsWith(requesterCanRead))),
    "my-work": reviewed ? undefined : or(
      and(eq(latest.status, "area_owner"), eq(latest.ownerId, employeeId), inArray(latest.areaId, ownerAreas)),
      and(eq(latest.status, "safety"), eq(latest.safetyId, employeeId), inArray(latest.areaId, safetyAreas)),
    ),
    register: and(inArray(latest.status, [...closablePermitStatuses, "closed"]),
      inArray(latest.areaId, areaIdsWith((scoped) => hasPermitPermission(scoped, "permit.view")))),
    "company-register": undefined,
  };
  const scoped = db.select({
    permitId: latest.permitId,
    revision: latest.revision,
    number: dailyPermitNumbers.number,
    status: latest.status,
    areaId: latest.areaId,
    plantId: permitAreas.plantId,
    areaName: sql<string>`${permitAreas.name}`.as("current_area_name"),
    plantName: sql<string>`${organizationUnits.name}`.as("current_plant_name"),
    ownerId: latest.ownerId,
    safetyId: latest.safetyId,
    finishesAt: latest.finishesAt,
    updatedAt: latest.updatedAt,
    reviewDecision: sql<Static<typeof reviewDecision> | null>`${latest.reviewDecision}`.as("last_review_decision"),
    canEditReturned: sql<boolean>`(${eq(latest.status, "returned")} and ${inArray(dailyDrafts.areaId, areaIdsWith(requesterCanEdit))})`.as("can_edit_returned"),
    canClose: sql<boolean>`(${inArray(latest.status, closablePermitStatuses)})`.as("can_close"),
    approvalsComplete: sql<boolean>`case when ${inArray(latest.status, [...closablePermitStatuses, "closed"])} then
      (${db.select({ total: count() }).from(dailyPermitDecisions).where(and(
        eq(dailyPermitDecisions.permitId, latest.permitId), eq(dailyPermitDecisions.revision, latest.revision),
        eq(dailyPermitDecisions.action, "approve"),
      ))}) = 2 else false end`.as("approvals_complete"),
    plant: sql<string>`${latest.snapshot}->>'plantName'`.as("snapshot_plant"),
    area: sql<string>`${latest.snapshot}->>'areaName'`.as("snapshot_area"),
    unit: sql<string>`${latest.snapshot}->>'unitName'`.as("unit_name"),
    contractor: sql<string>`${latest.snapshot}->>'contractorName'`.as("contractor_name"),
    description: sql<string>`${latest.snapshot}->'content'->>'description'`.as("description"),
    spot: sql<string>`${latest.snapshot}->'content'->>'spot'`.as("spot"),
    start: sql<string>`${latest.snapshot}->'content'->>'start'`.as("local_start"),
    finish: sql<string>`${latest.snapshot}->'content'->>'finish'`.as("local_finish"),
    zone: sql<string>`${latest.snapshot}->>'zone'`.as("zone"),
  }).from(latest)
    .innerJoin(dailyDrafts, eq(dailyDrafts.id, latest.permitId))
    .innerJoin(dailyPermitNumbers, eq(dailyPermitNumbers.permitId, latest.permitId))
    .innerJoin(permitAreas, eq(permitAreas.id, latest.areaId))
    .innerJoin(organizationUnits, eq(organizationUnits.id, permitAreas.plantId))
    .where(and(eq(organizationUnits.companyId, viewer.company.id), scope[queue])).as("visible_permits");

  return { scoped, areaIdsWith };
}

type ScopedPermits = ReturnType<typeof scopedPermits>["scoped"];

function requesterAction(scoped: ScopedPermits, now: Date) {
  return sql<boolean>`(${scoped.canEditReturned} or (${scoped.canClose} and
    (${eq(scoped.status, "legacy_hold")} or ${lte(scoped.finishesAt, now)})))`;
}

function presentPermit(row: Omit<Static<typeof permitSummary>, "id" | "number" | "updatedAt" | "serverTime" | "finishesAt" | "windowElapsed" | "reviewDecision"> & {
  permitId: string; number: number; updatedAt: Date; finishesAt: Date; reviewDecision?: Static<typeof reviewDecision> | null;
}, now: Date): Static<typeof permitSummary> {
  const { permitId, revision, number, status, description, area, plant, unit, spot, contractor,
    start, finish, zone, updatedAt, finishesAt, canEditReturned, canClose, approvalsComplete, coverageNeeded, reviewDecision } = row;
  return {
    id: permitId, revision, number: permitNumber(number), status, description, area, plant, unit, spot,
    contractor, start, finish, zone, updatedAt: updatedAt.toISOString(), windowElapsed: finishesAt <= now,
    serverTime: now.toISOString(), finishesAt: finishesAt.toISOString(), canEditReturned, canClose, approvalsComplete, coverageNeeded, reviewDecision: reviewDecision ?? undefined,
  };
}

export async function listRequestInbox(db: Database, viewer: PermitAccess, pages: Static<typeof requestInboxQuery>) {
  return db.transaction(async (tx): Promise<Static<typeof requestInbox>> => {
    const employeeId = viewer.member.id;
    const grants = await activePermitGrants(tx, viewer, employeeId);
    const { scoped, areaIdsWith } = scopedPermits(tx, viewer, "my-requests", grants);
    const needsAction = requesterAction(scoped, viewer.now);
    const latest = tx.select({
      status: dailyPermitRevisions.status,
      areaId: dailyPermitRevisions.areaId,
    }).from(dailyPermitRevisions)
      .where(eq(dailyPermitRevisions.permitId, dailyDrafts.id))
      .orderBy(desc(dailyPermitRevisions.revision)).limit(1).as("latest_for_draft");
    const drafts = tx.select({
      id: dailyDrafts.id,
      areaId: dailyDrafts.areaId,
      plant: sql<string>`${organizationUnits.name}`.as("draft_plant"),
      area: sql<string>`${permitAreas.name}`.as("draft_area"),
      zone: sql<string>`${organizationUnits.timeZone}`.as("draft_zone"),
      updatedAt: dailyDrafts.updatedAt,
      description: sql<string>`${dailyDrafts.content}->>'description'`.as("draft_description"),
      returned: sql<boolean>`${latest.status} is not null`.as("returned"),
      needsAction: sql<boolean>`(${latest.status} is not null and
        ${inArray(dailyDrafts.areaId, areaIdsWith(requesterCanEdit))})`.as("draft_needs_action"),
    }).from(dailyDrafts)
      .leftJoinLateral(latest, sql`true`)
      .innerJoin(permitAreas, eq(permitAreas.id, dailyDrafts.areaId))
      .innerJoin(organizationUnits, eq(organizationUnits.id, permitAreas.plantId))
      .where(and(
        eq(dailyDrafts.requesterId, employeeId),
        inArray(dailyDrafts.areaId, areaIdsWith((scoped) => hasPermitPermission(scoped, "permit.create"))),
        or(isNull(latest.status), and(
          eq(latest.status, "returned"),
          notInArray(latest.areaId, areaIdsWith(requesterCanRead)),
        )),
      )).as("inbox_drafts");
    const actionKeys = tx.select({
      id: sql<string>`${scoped.permitId}`.as("inbox_id"),
      draft: sql<boolean>`false`.as("is_draft"),
      returnedAt: sql`case when ${scoped.canEditReturned} then ${scoped.updatedAt} end`.as("returned_at"),
      closesAt: sql`case when ${scoped.canClose} then ${scoped.finishesAt} end`.as("closes_at"),
    }).from(scoped).where(needsAction).unionAll(tx.select({
      id: sql<string>`${drafts.id}`.as("inbox_id"),
      draft: sql<boolean>`true`.as("is_draft"),
      returnedAt: sql`${drafts.updatedAt}`.as("returned_at"),
      closesAt: sql`null::timestamptz`.as("closes_at"),
    }).from(drafts).where(sql`${drafts.needsAction}`)).as("action_keys");
    const [actionCount] = await tx.select({ total: count() }).from(actionKeys);
    const actionTotal = actionCount?.total ?? 0;
    const pageFor = (requested: string | undefined, total: number) =>
      Math.min(Number(requested ?? 1), Math.max(1, Math.ceil(total / pageSize)));
    const actionPage = pageFor(pages.action, actionTotal);
    const orderedKeys = await tx.select({ id: actionKeys.id, draft: actionKeys.draft }).from(actionKeys)
      .orderBy(sql`${actionKeys.returnedAt} desc nulls last`, asc(actionKeys.closesAt), asc(actionKeys.id))
      .limit(pageSize).offset((actionPage - 1) * pageSize);
    async function readPermitPage(group: "progress" | "history") {
      const filter = group === "progress"
        ? and(notInArray(scoped.status, closedStatuses), sql`not ${needsAction}`)
        : inArray(scoped.status, closedStatuses);
      const [matching] = await tx.select({ total: count() }).from(scoped).where(filter);
      const total = matching?.total ?? 0;
      const page = pageFor(pages[group], total);
      const permits = await tx.select().from(scoped).where(filter)
        .orderBy(desc(scoped.updatedAt), asc(scoped.permitId)).limit(pageSize).offset((page - 1) * pageSize);
      return { page, total, hasMore: page * pageSize < total, permits: permits.map((row) => presentPermit(row, viewer.now)) };
    }
    const draftIds = orderedKeys.filter(({ draft }) => draft).map(({ id }) => id);
    const permitIds = orderedKeys.filter(({ draft }) => !draft).map(({ id }) => id);
    const actionPermits = await tx.select().from(scoped).where(inArray(scoped.permitId, permitIds));
    const actionDrafts = await tx.select().from(drafts).where(inArray(drafts.id, draftIds));
    const savedDrafts = await tx.select().from(drafts).where(sql`not ${drafts.needsAction}`)
      .orderBy(desc(drafts.updatedAt), asc(drafts.id));
    const progress = await readPermitPage("progress");
    const history = await readPermitPage("history");
    function draftSummary({ id, areaId, description, plant, area, zone, updatedAt, returned }: (typeof savedDrafts)[number]) {
      return { id, areaId, description, plant, area, zone, updated: updatedAt.toISOString(), returned };
    }
    const byId = new Map<string, Static<typeof requestInbox>["action"]["records"][number]>();
    for (const row of actionPermits) byId.set(row.permitId, { kind: "permit", permit: presentPermit(row, viewer.now) });
    for (const row of actionDrafts) byId.set(row.id, { kind: "draft", draft: draftSummary(row) });
    return {
      employeeId,
      serverTime: viewer.now.toISOString(),
      action: {
        page: actionPage,
        total: actionTotal,
        hasMore: actionPage * pageSize < actionTotal,
        records: orderedKeys.map(({ id }) => byId.get(id)!),
      },
      progress,
      history,
      drafts: savedDrafts.map(draftSummary),
    };
  }, { isolationLevel: "repeatable read", accessMode: "read only" });
}

export async function listPermits(db: Database, viewer: PermitAccess | CompanyPermitAccess, query: ListQuery) {
  const requestGroup = query.queue === "my-requests" ? query.requestGroup : undefined;
  const reviewPage = query.queue === "my-work" && !query.reviewView ? query.reviewPage : undefined;
  if (reviewPage) {
    return db.transaction(async (tx) => {
      const active = await listPermitPage(tx, viewer, query);
      const history = await listPermitPage(tx, viewer, { ...query, reviewView: "reviewed", page: reviewPage, status: undefined });
      const mergeChoices = <Choice extends { id: string; name: string }>(current: Choice[], past: Choice[]) =>
        [...new Map([...current, ...past].map((choice) => [choice.id, choice])).values()]
          .sort((first, second) => first.name.localeCompare(second.name));
      return {
        ...active,
        plants: mergeChoices(active.plants, history.plants),
        areas: mergeChoices(active.areas, history.areas),
        reviewHistory: { page: history.page ?? 1, total: history.total ?? 0, permits: history.permits, hasMore: history.hasMore },
      };
    }, { isolationLevel: "repeatable read", accessMode: "read only" });
  }
  if (requestGroup) {
    return db.transaction((tx) => listPermitPage(tx, viewer, query, requestGroup), {
      isolationLevel: "repeatable read", accessMode: "read only",
    });
  }
  return listPermitPage(db, viewer, query);
}

async function listPermitPage(
  db: Reader, viewer: PermitAccess | CompanyPermitAccess, query: ListQuery, requestGroup?: ListQuery["requestGroup"],
) {
  const companyRegister = query.queue === "company-register";
  const myRequests = query.queue === "my-requests";
  const reviewed = query.queue === "my-work" && query.reviewView === "reviewed";
  const employeeId = "member" in viewer ? viewer.member.id : viewer.employeeId;
  if (query.from && query.through && query.from > query.through)
    throw new Problem(400, "REGISTER_WINDOW", "Choose an end date on or after the start date");
  const grants = companyRegister ? [] : await activePermitGrants(db, viewer, employeeId);
  const { scoped } = scopedPermits(db, viewer, query.queue, grants, reviewed);

  const { status, q, contractor } = query;
  const textMatch = (field: typeof scoped.description, value: string) =>
    sql`strpos(lower(${field}), lower(${value})) > 0`;
  let statusFilter;
  switch (status) {
    case "open":
      statusFilter = inArray(scoped.status, closablePermitStatuses);
      break;
    case "issued":
      statusFilter = inArray(scoped.status, [...closablePermitStatuses, "closed"]);
      break;
    case "elapsed":
      statusFilter = and(inArray(scoped.status, closablePermitStatuses), lte(scoped.finishesAt, viewer.now));
      break;
    case "pending":
      statusFilter = inArray(scoped.status, ["area_owner", "safety"]);
      break;
    default:
      statusFilter = status && eq(scoped.status, status);
  }
  // The My Requests scope already proves requester identity and current read access to the submitted area.
  const needsRequesterAction = requesterAction(scoped, viewer.now);
  const groupFilters = {
    action: needsRequesterAction,
    progress: and(notInArray(scoped.status, closedStatuses), sql`not ${needsRequesterAction}`),
    history: inArray(scoped.status, closedStatuses),
  };
  const reviewCoverage = query.queue === "my-work" && !reviewed ? approvalCoverage(await activePermitGrants(db, viewer)) : undefined;
  const areaOwner = sql<string>`concat(${scoped.areaId}, ':', ${scoped.ownerId})`;
  const safetyReviewer = sql<string>`concat(${scoped.areaId}, ':', ${scoped.safetyId})`;
  const reviewOrder = reviewCoverage ? [
    sql`case when ${or(
      lte(scoped.finishesAt, viewer.now),
      and(eq(scoped.status, "area_owner"), notInArray(areaOwner, [...reviewCoverage.areaOwner])),
      notInArray(safetyReviewer, [...reviewCoverage.safety]),
    )} then 1 else 0 end`,
    asc(scoped.finishesAt),
  ] : [];
  const requestOrder = requestGroup === "action" ? [
    desc(scoped.canEditReturned),
    asc(sql`case when ${scoped.canClose} then ${scoped.finishesAt} end`),
  ] : [];
  const search = q?.trim();
  const contractorSearch = contractor?.trim();
  const filters = and(
    requestGroup ? groupFilters[requestGroup] : undefined,
    statusFilter,
    query.plantId ? eq(scoped.plantId, query.plantId) : undefined,
    query.areaId ? eq(scoped.areaId, query.areaId) : undefined,
    search ? or(
      textMatch(scoped.description, search),
      sql`strpos(lower(concat('DWP-', lpad(${scoped.number}::text, greatest(6, length(${scoped.number}::text)), '0'))), lower(${search})) > 0`,
    ) : undefined,
    contractorSearch ? textMatch(scoped.contractor, contractorSearch) : undefined,
    query.from ? sql`${scoped.finish} > ${query.from + "T00:00"}` : undefined,
    query.through ? sql`left(${scoped.start}, 10) <= ${query.through}` : undefined,
  );
  const compactWork = query.queue === "my-work" && !!query.reviewPage;
  const take = compactWork ? workPageSize : pageSize;
  const [workCount] = compactWork ? await db.select({ total: count() }).from(scoped).where(filters) : [];
  const requestedPage = Number(query.page ?? "1");
  const shownPage = workCount ? Math.min(requestedPage, Math.max(1, Math.ceil(workCount.total / take))) : requestedPage;
  const offset = (shownPage - 1) * take;
  const [results, facets, counts, totals] = await Promise.all([
    db.select().from(scoped).where(filters).orderBy(
      ...reviewOrder,
      ...requestOrder,
      ...(reviewCoverage ? [] : [desc(reviewed ? sql`(${scoped.reviewDecision}->>'at')::timestamptz` : scoped.updatedAt)]),
      asc(scoped.permitId),
    ).limit(take + 1).offset(offset),
    myRequests ? [] : db.selectDistinct({
      plantId: scoped.plantId, plant: scoped.plantName, areaId: scoped.areaId, area: scoped.areaName,
    }).from(scoped).orderBy(scoped.plantName, scoped.areaName),
    companyRegister ? db.select({ status: scoped.status, total: count() }).from(scoped).groupBy(scoped.status) : [],
    requestGroup ? db.select({ total: count() }).from(scoped).where(filters) : [],
  ]);
  const page = results.slice(0, take);
  const coverage = reviewCoverage ?? (companyRegister &&
    page.some((row) => row.status === "area_owner" || row.status === "safety")
    ? approvalCoverage(await activePermitGrants(db, viewer)) : undefined);
  const permits = page.map((row) => presentPermit({
    ...row,
    canEditReturned: myRequests ? row.canEditReturned : undefined,
    canClose: myRequests ? row.canClose : undefined,
    coverageNeeded: coverage ? missingApprovalCoverage(row, coverage) : undefined,
  }, viewer.now));
  const levels = new Map(counts.map(({ status, total }) => [status, total]));
  return {
    employeeId, permits, hasMore: results.length > take, total: workCount?.total ?? totals[0]?.total,
    page: compactWork ? shownPage : undefined, pageSize: compactWork ? take : undefined,
    plants: [...new Map(facets.map(({ plantId, plant }) => [plantId, { id: plantId, name: plant }])).values()],
    areas: facets.map(({ areaId, area, plantId }) => ({ id: areaId, name: area, plantId })),
    activity: companyRegister ? {
      pending: (levels.get("area_owner") ?? 0) + (levels.get("safety") ?? 0),
      issued: (levels.get("approved") ?? 0) + (levels.get("legacy_hold") ?? 0),
      closed: levels.get("closed") ?? 0,
      rejected: levels.get("rejected") ?? 0,
    } : undefined,
  };
}
