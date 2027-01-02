import { and, desc, eq, gt, inArray, isNotNull, isNull, lte, ne, notExists, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { activePermitGrants, approvalCoverage, approvalCoverageKey, requesterCanRead, type PermitAccess } from "./daily-permit-access.js";
import { permitNumber, scopedPermits } from "./daily-permit-list.js";
import type { Reader, Transaction } from "./db/database.js";
import {
  dailyDrafts, dailyNotifications as notices, organizationUnits, pushDevices,
  vehicleEvents, vehiclePermits as vehicles, vehicleWorkLinks,
} from "./db/schema.js";
import { admissionState, admissionWork, canCancelArrival, canRead, currentWork, findVehicle, interventionActions,
  nextAction, officers, vehicleInterventionGrants, type VehicleAction, type VehicleRecord, type VehicleSnapshot } from "./vehicle-entry.js";
import { vehiclePermitNumber, vehiclePilotEnabled } from "./vehicle-permit-status.js";
import { gateDispositionPending, matchesLinkedRevision, wasVehicleInterrupted } from "./vehicle-work-interruption.js";

type Grants = Awaited<ReturnType<typeof activePermitGrants>>;
type Notice = typeof notices.$inferSelect;
type Vehicle = typeof vehicles.$inferSelect;
export type VehicleKind = "vehicle_verify" | "vehicle_safety" | "vehicle_gate" | "vehicle_ready" |
  "vehicle_admitted" | "vehicle_held" | "vehicle_rejected" | "vehicle_cancelled" | "vehicle_revoked" |
  "vehicle_disposition" | "vehicle_resolved" | "vehicle_linked_hold";

function groupBy<T, K>(values: T[], key: (value: T) => K) {
  const groups = new Map<K, T[]>();
  for (const value of values) {
    const id = key(value);
    const group = groups.get(id);
    if (group) group.push(value);
    else groups.set(id, [value]);
  }
  return groups;
}

function safetyAudience(row: Vehicle, id: string, grants: Grants) {
  const works = row.snapshot?.works;
  if (!works?.length) return false;
  const coverage = approvalCoverage(grants);
  return works.every(w => coverage.safety.has(approvalCoverageKey(w.areaId, id))) &&
    (row.safetyId === id || vehicleInterventionGrants(row, grants).length > 0 ||
      works.some(w => grants.some(g => g.assignment.areaId === w.areaId && g.role.permissions.includes("permit.view"))));
}

function gateOfficer(row: Vehicle, id: string, grants: Grants) {
  return officers(grants, row.plantId, row.requesterId).some(o => o.id === id);
}

export function vehicleGateCutoff(snapshot: VehicleSnapshot) {
  return Math.min(Date.parse(snapshot.window.finish), ...snapshot.works.map(work => Date.parse(work.finish)));
}

// One notice per employee for each decision. The independent gate reminder is
// scheduled by the worker from the durable approval.
export async function notifyVehicle(tx: Transaction, access: PermitAccess, row: Vehicle,
  eventId: string, action: Exclude<VehicleAction, "save">) {
  if (!row.snapshot) return;
  const recipients = new Map<string, typeof notices.$inferInsert>();
  function add(employeeId: string, kind: VehicleKind, push = true) {
    recipients.set(employeeId, { employeeId, vehicleId: row.id, revision: row.version, eventId,
      kind, dueAt: access.now, push: push && employeeId !== access.member.id });
  }
  if (action === "submit") add(row.securityId!, "vehicle_verify");
  else if (action === "verify") add(row.safetyId!, "vehicle_safety");
  else {
    const kind = {
      approve: "vehicle_ready", admit: "vehicle_admitted", cancel: "vehicle_cancelled",
      reject: row.status === "revoked" ? "vehicle_revoked" : "vehicle_rejected",
      hold: "vehicle_held", disposition: "vehicle_resolved",
    } as const;
    const event = kind[action];
    if (action !== "disposition") {
      const after = await findVehicle(tx, access.company.id, row.id);
      if (!after) throw new Error("Missing vehicle after decision");
      const all = await activePermitGrants(tx, access);
      const groups = groupBy(all.filter(g => g.plantId === row.plantId), g => g.employee.id);
      for (const [id, grants] of groups) {
        if ((action === "approve" || action === "admit") && safetyAudience(row, id, grants))
          add(id, event, false);
        if (after.wasInterrupted && vehicleInterventionGrants(row, grants).length) {
          const disposition = row.status !== "held" && after.gateDispositionPending && gateOfficer(row, id, grants);
          add(id, disposition ? "vehicle_disposition" : event);
        }
      }
      if (action === "hold") {
        const areas = new Map(row.snapshot.works.map(work => [work.id, work.areaId]));
        const linked = await tx.select({ id: dailyDrafts.id, employee: dailyDrafts.requesterId })
          .from(dailyDrafts).where(inArray(dailyDrafts.id, [...areas.keys()]));
        for (const { id, employee } of linked) {
          const scoped = (groups.get(employee) ?? []).filter(g => g.assignment.areaId === areas.get(id));
          if (!recipients.has(employee) || requesterCanRead(scoped))
            add(employee, "vehicle_linked_hold");
        }
      }
    }
    add(row.requesterId, event, action !== "disposition" && action !== "admit");
  }
  await tx.insert(notices).values([...recipients.values()]).onConflictDoNothing();
}

export function vehicleDutyIds() {
  return [...new Set((process.env.PTW_VEHICLE_DUTY_IDS ?? "").split(",").map(value => value.trim().toLowerCase())
    .filter(value => /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value)))];
}

export async function scheduleVehicleGateNotices(db: Reader, access: Pick<PermitAccess, "company" | "now">) {
  const onDuty = new Set(vehicleDutyIds());
  if (!vehiclePilotEnabled() || !onDuty.size) return;
  const grants = await activePermitGrants(db, access);
  const plants = groupBy(grants.filter(({ assignment, plantId, employee, role }) =>
    assignment.areaId === plantId && role.permissions.includes("permit.vehicle_gate") && onDuty.has(employee.id)),
  grant => grant.plantId);
  if (!plants.size) return;

  const existing = alias(notices, "gate_notice");
  const start = sql`(${vehicles.snapshot}->'window'->>'start')::timestamptz`;
  const now = access.now.toISOString();
  const candidates = await db.selectDistinct({
    vehicleId: vehicles.id, revision: vehicles.version, eventId: notices.eventId, employeeId: pushDevices.employeeId,
    dueAt: notices.dueAt,
  }).from(vehicles)
    .innerJoin(organizationUnits, eq(organizationUnits.id, vehicles.plantId))
    .innerJoin(notices, and(eq(notices.vehicleId, vehicles.id), eq(notices.employeeId, vehicles.requesterId),
      eq(notices.revision, vehicles.version), eq(notices.kind, "vehicle_ready")))
    .innerJoin(pushDevices, and(ne(pushDevices.employeeId, vehicles.requesterId), ne(pushDevices.employeeId, vehicles.safetyId),
      or(...[...plants].map(([plant, scope]) => and(eq(vehicles.plantId, plant),
        inArray(pushDevices.employeeId, scope.map(g => g.employee.id)))))))
    .where(and(eq(organizationUnits.companyId, access.company.id), eq(vehicles.status, "ready"), lte(notices.dueAt, access.now),
      sql`${start} <= ${now}::timestamptz and (${vehicles.snapshot}->'window'->>'finish')::timestamptz > ${now}::timestamptz`,
      sql`not exists (select 1 from jsonb_array_elements(${vehicles.snapshot}->'works') as linked(value)
        where (linked.value->>'finish')::timestamptz <= ${now}::timestamptz)`,
      notExists(db.select({ id: existing.id }).from(existing).where(and(eq(existing.vehicleId, vehicles.id),
        eq(existing.employeeId, pushDevices.employeeId), eq(existing.eventId, notices.eventId), eq(existing.kind, "vehicle_gate"))))))
    .orderBy(notices.dueAt, vehicles.id, pushDevices.employeeId).limit(500);
  if (candidates.length) await db.insert(notices).values(candidates.map(candidate => ({
    ...candidate, dueAt: access.now, kind: "vehicle_gate" as const, push: true,
  }))).onConflictDoNothing();
}

type Linked = Awaited<ReturnType<typeof currentWork>>;
function taskFor(row: VehicleRecord, access: PermitAccess, grants: Grants, linked: Linked = []) {
  const snapshot = row.snapshot;
  if (!snapshot) return;
  const stage = nextAction(row, access, grants);
  const interventions = interventionActions(row, access, grants);
  const base = { vehicle: true, permit: row.id, revision: row.version, number: vehiclePermitNumber(row.number),
    area: snapshot.plantName, zone: snapshot.zone, requester: false, blocked: false };
  if (interventions.includes("disposition")) return { ...base, action: "Record gate disposition" };
  if (interventions.includes("reject")) return { ...base, action: "Resolve vehicle hold" };
  if (!stage) {
    if (canCancelArrival(row, access, grants)) return { ...base, action: "Cancel elapsed vehicle arrival" };
    return;
  }
  if (stage === "verify") return { ...base, cutoff: snapshot.window.finish, action: "Verify arriving vehicle" };
  if (stage === "approve") return { ...base, cutoff: snapshot.window.finish, action: "Review Vehicle Entry" };
  const admission = admissionState(row, access, linked);
  if (admission === "future") return;
  if (admission === "blocked")
    return { ...base, blocked: true, action: "Admission blocked · Check linked work and window" };
  return { ...base, cutoff: new Date(vehicleGateCutoff(snapshot)).toISOString(), action: "Record admission" };
}

function recipient(row: VehicleRecord, notice: Notice, access: PermitAccess, grants: Grants) {
  const id = access.member.id;
  if (!canRead(row, access, grants)) return false;
  if (row.requesterId === id) return grants.some(g => g.plantId === row.plantId);
  switch (notice.kind) {
    case "vehicle_verify": return row.securityId === id && gateOfficer(row, id, grants);
    case "vehicle_safety": return row.safetyId === id && safetyAudience(row, id, grants);
    case "vehicle_gate": return row.safetyId !== id && gateOfficer(row, id, grants);
    case "vehicle_ready": case "vehicle_admitted": return safetyAudience(row, id, grants);
    case "vehicle_disposition": return gateOfficer(row, id, grants) && !!vehicleInterventionGrants(row, grants).length;
    case "vehicle_held": case "vehicle_revoked": case "vehicle_cancelled":
      return !!vehicleInterventionGrants(row, grants).length;
    default: return false;
  }
}

async function affectedWork(db: Reader, access: PermitAccess, grants: Grants, ids: string[]) {
  const results = new Map<string, { permit: string; revision: number; number: number; area: string; zone: string; ongoing: boolean }>();
  if (!ids.length) return results;
  const { scoped } = scopedPermits(db, access, "my-requests", grants);
  const replaced = db.select({ eventId: vehicleEvents.operationId }).from(vehicleEvents)
    .innerJoin(vehicles, eq(vehicles.id, vehicleEvents.vehicleId))
    .innerJoin(vehicleWorkLinks, and(eq(vehicleWorkLinks.vehicleId, vehicles.id), eq(vehicleWorkLinks.workId, scoped.permitId)))
    .where(and(eq(vehicleEvents.action, "admit"), ne(vehicles.id, notices.vehicleId),
      gt(vehicleEvents.occurredAt, notices.dueAt), matchesLinkedRevision(scoped.permitId, scoped.revision)));
  const ongoing = sql<boolean>`(${scoped.vehicleWorkBlocked} and
    ${inArray(scoped.status, ["approved", "held", "legacy_hold"])} and ${notExists(replaced)})`;
  const rows = await db.selectDistinctOn([notices.id], {
    id: notices.id, permit: scoped.permitId, revision: scoped.revision, number: scoped.number,
    area: scoped.area, zone: scoped.zone, ongoing,
  }).from(notices)
    .innerJoin(vehicles, eq(vehicles.id, notices.vehicleId))
    .innerJoin(vehicleWorkLinks, eq(vehicleWorkLinks.vehicleId, vehicles.id))
    .innerJoin(scoped, and(eq(vehicleWorkLinks.workId, scoped.permitId), matchesLinkedRevision(scoped.permitId, scoped.revision)))
    .where(and(inArray(notices.id, ids), eq(notices.kind, "vehicle_linked_hold"), eq(notices.employeeId, access.member.id)))
    .orderBy(notices.id, desc(ongoing), scoped.number);
  for (const { id, ...work } of rows) results.set(id, work);
  return results;
}

export async function resolveVehicleNotice(db: Reader, access: PermitAccess, notice: Notice) {
  if (!vehiclePilotEnabled() || !notice.vehicleId) return;
  const row = await findVehicle(db, access.company.id, notice.vehicleId);
  if (!row) return;
  const id = access.member.id;
  const grants = await activePermitGrants(db, access, id);
  if (notice.kind === "vehicle_linked_hold") {
    const work = (await affectedWork(db, access, grants, [notice.id])).get(notice.id);
    if (!work) return;
    return { notice, permit: work.permit, revision: work.revision, requester: true, current: work.ongoing, actionable: work.ongoing };
  }
  if (!recipient(row, notice, access, grants)) return;
  const requester = row.requesterId === id;
  const current = row.version === notice.revision;
  const assigned = notice.kind === "vehicle_verify" || notice.kind === "vehicle_safety";
  const continuingRestriction = (notice.kind === "vehicle_revoked" && row.status === "revoked") ||
    (notice.kind === "vehicle_cancelled" && row.status === "cancelled");
  let actionable = (current || continuingRestriction) && (requester || assigned || vehicleDutyIds().includes(id));
  if (actionable && assigned) {
    actionable = nextAction(row, access, grants) === (notice.kind === "vehicle_verify" ? "verify" : "approve");
  } else if (actionable && notice.kind === "vehicle_gate") {
    actionable = nextAction(row, access, grants) === "admit" &&
      admissionState(row, access, await currentWork(db, row.plantId, { ids: row.content.workIds })) === "available";
  } else if (actionable && notice.kind === "vehicle_disposition") {
    actionable = interventionActions(row, access, grants).includes("disposition");
  }
  return { notice, vehicle: true, permit: row.id, revision: row.version, requester, current, actionable };
}

const retainedUpdates = ["vehicle_ready", "vehicle_admitted", "vehicle_linked_hold", "vehicle_revoked", "vehicle_cancelled"] as const;
const taskNotices = ["vehicle_verify", "vehicle_safety", "vehicle_gate", "vehicle_disposition"];

export async function vehicleInbox(db: Reader, access: PermitAccess, grants: Grants, expanded: boolean) {
  const tasks: NonNullable<ReturnType<typeof taskFor>>[] = [];
  const updates: { id: string; dueAt: Date; seenAt: Date | null; number: string; area: string; zone: string; kind: string }[] = [];
  const cutoffs: string[] = [];
  if (!vehiclePilotEnabled() || !grants.length) return { tasks, updates, cutoffs };
  const id = access.member.id;
  const gatePlants = grants.filter(g => g.assignment.areaId === g.plantId && g.role.permissions.includes("permit.vehicle_gate"))
    .map(g => g.plantId);
  const rows = await db.select({ row: vehicles, notice: notices, gateDispositionPending: gateDispositionPending(db),
    wasInterrupted: wasVehicleInterrupted(db) }).from(vehicles)
    .innerJoin(organizationUnits, eq(organizationUnits.id, vehicles.plantId))
    .leftJoin(notices, and(eq(notices.vehicleId, vehicles.id), eq(notices.employeeId, id), lte(notices.dueAt, access.now),
      or(eq(notices.revision, vehicles.version), inArray(notices.kind, [...retainedUpdates])),
      expanded ? undefined : isNull(notices.seenAt)))
    .where(and(eq(organizationUnits.companyId, access.company.id),
      inArray(vehicles.plantId, [...new Set(grants.map(g => g.plantId))]),
      or(isNotNull(notices.id), and(eq(vehicles.status, "security"), eq(vehicles.securityId, id)),
        and(eq(vehicles.status, "safety"), eq(vehicles.safetyId, id)),
        eq(vehicles.status, "held"), and(inArray(vehicles.plantId, gatePlants),
          or(eq(vehicles.status, "ready"), gateDispositionPending(db))))))
    .orderBy(vehicles.updatedAt, vehicles.id);
  const byVehicle = groupBy(rows, item => item.row.id);
  const links = await admissionWork(db, [...byVehicle.values()].map(group => group[0]!.row), access, grants);
  const affected = await affectedWork(db, access, grants, rows.flatMap(({ notice }) =>
    notice?.kind === "vehicle_linked_hold" ? [notice.id] : []));
  for (const [vehicleId, group] of byVehicle) {
    const { row, gateDispositionPending, wasInterrupted } = group[0]!;
    const record = { ...row, gateDispositionPending, wasInterrupted };
    const snapshot = row.snapshot;
    if (!snapshot) continue;
    if (nextAction(row, access, grants) === "admit") {
      cutoffs.push(snapshot.window.start, snapshot.window.finish, ...snapshot.works.map(work => work.finish));
    }
    const task = taskFor(record, access, grants, links.get(vehicleId));
    if (task) tasks.push(task);
    for (const { notice } of group) {
      if (!notice || taskNotices.includes(notice.kind) || (task && notice.kind === "vehicle_held")) continue;
      const linked = affected.get(notice.id);
      if (notice.kind === "vehicle_linked_hold" ? !linked?.ongoing : !recipient(record, notice, access, grants)) continue;
      updates.push({ id: notice.id, dueAt: notice.dueAt, seenAt: notice.seenAt, kind: notice.kind,
        number: linked ? permitNumber(linked.number) : vehiclePermitNumber(row.number),
        area: linked?.area ?? snapshot.plantName, zone: linked?.zone ?? snapshot.zone });
    }
  }
  return { tasks, updates, cutoffs };
}
