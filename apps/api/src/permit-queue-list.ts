import { and, asc, count, desc, eq, gt, inArray, lte, notInArray, or, sql } from "drizzle-orm";
import { Type, type Static } from "typebox";
import {
  activePermitGrants, approvalCoverage, closablePermitStatuses, missingApprovalCoverage,
  type CompanyPermitAccess, type PermitAccess,
} from "./daily-permit-access.js";
import { permitListQuery, permitPageFilters, permitSummary, presentPermit, scopedPermits } from "./daily-permit-list.js";
import type { Database } from "./db/database.js";
import { uuidSchema } from "./license.js";
import { Problem } from "./problems.js";
import { listVehicleQueue, vehicleQueueSummary } from "./vehicle-entry.js";
import { vehiclePilotEnabled } from "./vehicle-permit-status.js";

const queueView = Type.Union([
  Type.Literal("assigned"), Type.Literal("attention"), Type.Literal("reviewed"),
  Type.Literal("open"), Type.Literal("held"), Type.Literal("history"), Type.Literal("pending"),
  Type.Literal("all"),
]);
type View = Static<typeof queueView>;
const fields = permitListQuery.properties;

export const permitQueueQuery = Type.Object({
  queue: Type.Union([Type.Literal("my-work"), Type.Literal("register"), Type.Literal("company-register")]),
  view: Type.Optional(queueView),
  permitType: Type.Optional(Type.Union([Type.Literal("daily"), Type.Literal("vehicle")])),
  q: fields.q, status: fields.status, plantId: fields.plantId, areaId: fields.areaId,
  from: fields.from, through: fields.through, contractor: fields.contractor, page: fields.page,
});

const choice = Type.Object({ id: uuidSchema, name: Type.String() });
const countsSchema = Type.Object({
  assigned: Type.Integer(), attention: Type.Integer(), reviewed: Type.Integer(),
  open: Type.Integer(), held: Type.Integer(), history: Type.Integer(), pending: Type.Integer(),
  all: Type.Integer(),
});
export const permitQueue = Type.Object({
  employeeId: uuidSchema,
  serverTime: Type.String(),
  view: queueView,
  counts: countsSchema,
  page: Type.Integer({ minimum: 1 }),
  total: Type.Integer({ minimum: 0 }),
  pageSize: Type.Integer({ minimum: 1 }),
  plants: Type.Array(choice),
  areas: Type.Array(Type.Object({ ...choice.properties, plantId: uuidSchema })),
  records: Type.Array(Type.Union([
    Type.Object({ kind: Type.Literal("permit"), view: queueView, permit: permitSummary }),
    Type.Object({ kind: Type.Literal("vehicle"), view: queueView, vehicle: vehicleQueueSummary }),
  ])),
});

type QueueRecord = Static<typeof permitQueue>["records"][number];
type VehicleRow = Awaited<ReturnType<typeof listVehicleQueue>>["rows"][number];

function vehicleView({ entry, elapsed }: VehicleRow, work: boolean): View {
  if (work) {
    return entry.status === "held" || entry.gateDispositionPending || entry.admissionBlocked || elapsed ? "attention" : "assigned";
  }
  if (entry.status === "held") return "held";
  if (entry.gateDispositionPending || entry.status === "ready" || entry.status === "admitted") return "open";
  return entry.status === "security" || entry.status === "safety" ? "pending" : "history";
}

function mergedChoices<T extends { id: string; name: string }>(choices: T[]) {
  return [...new Map(choices.map((item) => [item.id, item])).values()]
    .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}

export async function listPermitQueue(
  db: Database, viewer: PermitAccess | CompanyPermitAccess, query: Static<typeof permitQueueQuery>,
) {
  if (query.from && query.through && query.from > query.through)
    throw new Problem(400, "REGISTER_WINDOW", "Choose an end date on or after the start date");
  return db.transaction(async (tx): Promise<Static<typeof permitQueue> & { recheckAt?: number }> => {
    const employeeId = "member" in viewer ? viewer.member.id : viewer.employeeId;
    const work = query.queue === "my-work";
    const admin = query.queue === "company-register";
    const grants = admin ? [] : await activePermitGrants(tx, viewer, employeeId);
    const coverage = work || admin ? approvalCoverage(await activePermitGrants(tx, viewer)) : undefined;
    const { scoped } = scopedPermits(tx, viewer, query.queue, grants);
    const reviewed = work ? scopedPermits(tx, viewer, "my-work", grants, true).scoped : undefined;
    const pending = inArray(scoped.status, ["area_owner", "safety", "returned"]);
    const hold = or(inArray(scoped.status, ["held", "legacy_hold"]), and(eq(scoped.status, "approved"), scoped.vehicleWorkBlocked));
    const needsAttention = work && coverage ? or(
      eq(scoped.status, "held"),
      lte(scoped.finishesAt, viewer.now),
      and(eq(scoped.status, "area_owner"), notInArray(
        sql<string>`concat(${scoped.areaId}, ':', ${scoped.ownerId})`, [...coverage.areaOwner],
      )),
      and(inArray(scoped.status, ["area_owner", "safety"]), notInArray(
        sql<string>`concat(${scoped.areaId}, ':', ${scoped.safetyId})`, [...coverage.safety],
      )),
    ) : sql`false`;
    const activeView = work ? sql<View>`case when ${needsAttention} then 'attention' else 'assigned' end`
      : sql<View>`case when ${hold} then 'held' when ${inArray(scoped.status, [...closablePermitStatuses])} then 'open'
          when ${pending} then 'pending' else 'history' end`;
    const allowDaily = query.permitType !== "vehicle";
    const daily = tx.select({
      id: sql<string>`${scoped.permitId}`.as("id"),
      revision: sql<number>`${scoped.revision}`.as("revision"),
      kind: sql<"permit" | "vehicle">`'permit'::text`.as("kind"),
      view: activeView.as("view"),
      eventAt: sql`${scoped.updatedAt}`.as("event_at"),
      dueAt: sql`${scoped.finishesAt}`.as("due_at"),
    }).from(scoped).where(and(
      allowDaily ? undefined : sql`false`,
      permitPageFilters(scoped, query, viewer.now),
    ));
    if (reviewed) daily.unionAll(tx.select({
      id: sql<string>`${reviewed.permitId}`.as("id"),
      revision: sql<number>`${reviewed.revision}`.as("revision"),
      kind: sql<"permit" | "vehicle">`'permit'::text`.as("kind"),
      view: sql<View>`'reviewed'::text`.as("view"),
      eventAt: sql`(${reviewed.reviewDecision}->>'at')::timestamptz`.as("event_at"),
      dueAt: sql`null::timestamptz`.as("due_at"),
    }).from(reviewed).where(and(
      allowDaily ? undefined : sql`false`,
      permitPageFilters(reviewed, { ...query, status: undefined }, viewer.now),
    )));

    const vehicles = vehiclePilotEnabled() && query.permitType !== "daily"
      ? await listVehicleQueue(tx, viewer, grants, query)
      : undefined;
    const vehicleRecords = new Map<string, VehicleRow>();
    const vehicleKeys = vehicles ? [
      ...vehicles.rows.map((row) => ({ row, view: vehicleView(row, work) })),
      ...vehicles.history.map((row) => ({ row, view: "reviewed" as const })),
    ].map(({ row, view }) => {
      const revision = row.entry.reviewedSubmission ?? 0;
      vehicleRecords.set(row.entry.id + ":" + revision, row);
      return { id: row.entry.id, revision, view, event_at: row.reviewedAt ?? row.updatedAt,
        due_at: view === "reviewed" ? undefined : row.entry.window?.finish };
    }) : [];
    if (vehicleKeys.length) daily.unionAll(tx.select({
      id: sql<string>`vehicle_key.id`.as("id"),
      revision: sql<number>`vehicle_key.revision`.as("revision"),
      kind: sql<"permit" | "vehicle">`'vehicle'::text`.as("kind"),
      view: sql<View>`vehicle_key.view`.as("view"),
      eventAt: sql`vehicle_key.event_at`.as("event_at"),
      dueAt: sql`vehicle_key.due_at`.as("due_at"),
    }).from(sql`jsonb_to_recordset(${JSON.stringify(vehicleKeys)}::jsonb)
      as vehicle_key(id uuid, revision integer, view text, event_at timestamptz, due_at timestamptz)`));
    const keys = daily.as("queue_keys");
    const counts: Record<View, number> = {
      assigned: 0, attention: 0, reviewed: 0, open: 0, held: 0, history: 0, pending: 0, all: 0,
    };
    // Permits that have yet to enter the elapsed filter are absent from the grouped query.
    let recheckAt = vehicles?.recheckAt ?? Infinity;
    if (allowDaily && query.status === "elapsed") {
      const [next] = await tx.select({
        time: sql<number | null>`extract(epoch from min(${scoped.finishesAt})) * 1000`.mapWith(Number),
      }).from(scoped).where(and(
        permitPageFilters(scoped, { ...query, status: undefined }, viewer.now),
        inArray(scoped.status, [...closablePermitStatuses]),
        gt(scoped.finishesAt, viewer.now),
      ));
      if (next?.time != null) recheckAt = Math.min(recheckAt, next.time);
    }
    const groups = await tx.select({
      view: keys.view,
      total: count(),
      nextDue: sql<number | null>`extract(epoch from min(${keys.dueAt})
        filter (where ${keys.dueAt} > ${viewer.now.toISOString()}::timestamptz)) * 1000`.mapWith(Number),
    }).from(keys).groupBy(keys.view);
    for (const group of groups) {
      if (group.nextDue !== null && group.view !== "reviewed" && group.view !== "history")
        recheckAt = Math.min(recheckAt, group.nextDue);
      counts[group.view] = group.total;
      counts.all += group.total;
    }
    if (!work) counts.open += counts.held;
    const requested = query.view ?? (query.q?.trim() || query.status ? "all" : undefined);
    const options: View[] = work ? ["assigned", "attention", "reviewed", "all"]
      : ["open", "held", "history", "all", ...(admin ? ["pending" as const] : [])];
    const view = requested && options.includes(requested) ? requested
      : admin ? "all" : work ? counts.assigned ? "assigned" : counts.attention ? "attention"
        : counts.reviewed ? "reviewed" : "assigned" : "open";
    const withinView = view === "all" ? undefined : view === "open" ? inArray(keys.view, ["open", "held"]) : eq(keys.view, view);
    const total = counts[view];
    const pageSize = 5;
    const page = Math.min(Number(query.page ?? 1), Math.max(1, Math.ceil(total / pageSize)));
    const keysOnPage = await tx.select({ id: keys.id, revision: keys.revision, kind: keys.kind, view: keys.view })
      .from(keys).where(withinView)
      .orderBy(...(view === "assigned" || view === "attention" ? [asc(keys.dueAt)] : []),
        desc(keys.eventAt), asc(keys.id), asc(keys.kind), desc(keys.revision), asc(keys.view))
      .limit(pageSize).offset((page - 1) * pageSize);
    const currentIds = keysOnPage.filter((key) => key.kind === "permit" && key.view !== "reviewed").map(({ id }) => id);
    const pastIds = keysOnPage.filter((key) => key.kind === "permit" && key.view === "reviewed").map(({ id }) => id);
    const [current, past, currentChoices, pastChoices] = await Promise.all([
      currentIds.length ? tx.select().from(scoped).where(inArray(scoped.permitId, currentIds)) : [],
      reviewed && pastIds.length ? tx.select().from(reviewed).where(inArray(reviewed.permitId, pastIds)) : [],
      tx.selectDistinct({ id: scoped.areaId, name: scoped.areaName, plantId: scoped.plantId, plant: scoped.plantName }).from(scoped),
      reviewed ? tx.selectDistinct({ id: reviewed.areaId, name: reviewed.areaName, plantId: reviewed.plantId, plant: reviewed.plantName }).from(reviewed) : [],
    ]);
    const activeById = new Map(current.map((row) => [row.permitId, row]));
    const pastById = new Map(past.map((row) => [row.permitId, row]));
    const records = keysOnPage.map((key): QueueRecord => {
      if (key.kind === "vehicle") {
        const { entry, contractor, elapsed, reviewedAt } = vehicleRecords.get(key.id + ":" + key.revision)!;
        return {
          kind: "vehicle", view: key.view,
          vehicle: { ...entry, contractor, elapsed, reviewedAt: reviewedAt?.toISOString() },
        };
      }
      const row = (key.view === "reviewed" ? pastById : activeById).get(key.id)!;
      return {
        kind: "permit", view: key.view,
        permit: presentPermit({
          ...row, canClose: undefined, canEditReturned: undefined,
          coverageNeeded: coverage && key.view !== "reviewed" ? missingApprovalCoverage(row, coverage) : undefined,
        }, viewer.now),
      };
    });
    const choices = [...currentChoices, ...pastChoices];
    return {
      employeeId, serverTime: viewer.now.toISOString(), view, counts, total, page, pageSize, records,
      recheckAt: Number.isFinite(recheckAt) ? recheckAt : undefined,
      plants: mergedChoices([...choices.map(({ plantId, plant }) => ({ id: plantId, name: plant })), ...(vehicles?.plants ?? [])]),
      areas: mergedChoices([...choices.map(({ id, name, plantId }) => ({ id, name, plantId })), ...(vehicles?.areas ?? [])]),
    };
  }, { isolationLevel: "repeatable read", accessMode: "read only" });
}
