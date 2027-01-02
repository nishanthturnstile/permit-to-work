import { notifyVehicle } from "./vehicle-notifications.js";
import { createHash } from "node:crypto";
import { and, desc, eq, gt, inArray, isNull, or, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import type { TypeBoxTypeProvider } from "@fastify/type-provider-typebox";
import { Type, type Static } from "typebox";
import { lockInstallation, type Database, type Reader } from "./db/database.js";
import { audit, contractors, dailyPermitNumbers, dailyPermitRevisions, organizationUnits, permitAreas, vehicleEvents, vehiclePermits, vehicleWorkLinks } from "./db/schema.js";
import { activePermitGrants, approvalCoverage, interventionCoverage, issuedPermitStatuses, type AuthorizeCompanyPermitAccess, type AuthorizePermitAccess, type CompanyPermitAccess, type PermitAccess } from "./daily-permit-access.js";
import { loadPhoto, storePhoto } from "./daily-evidence.js";
import { permitNumber, permitStatus } from "./daily-permit-list.js";
import { uuidSchema } from "./license.js";
import { Problem, problemResponse } from "./problems.js";
import { gateDispositionPending, matchesLinkedRevision, vehicleWorkIsBlocked, wasVehicleInterrupted } from "./vehicle-work-interruption.js";

import { vehiclePermitNumber, vehiclePermitStatus, vehiclePilotEnabled, type VehicleStatus } from "./vehicle-permit-status.js";
export { vehiclePilotEnabled, type VehicleStatus } from "./vehicle-permit-status.js";

const interventionAction = Type.Union([Type.Literal("hold"), Type.Literal("reject"), Type.Literal("cancel"), Type.Literal("disposition")]);
const action = Type.Union([Type.Literal("save"), Type.Literal("submit"), Type.Literal("verify"), Type.Literal("approve"), Type.Literal("admit"), ...interventionAction.anyOf]);
export type VehicleAction = Static<typeof action>;
type InterventionAction = Static<typeof interventionAction>;
const choice = Type.Object({ id: uuidSchema, name: Type.String() });
const text = Type.String({ maxLength: 200 });
const notes = Type.String({ maxLength: 1500 });
const photoSchema = Type.String({ minLength: 1, maxLength: 1500000 });
const checklist = Type.Object({
  identity: Type.Boolean(), documents: Type.Boolean(), condition: Type.Boolean(),
  lifting: Type.Boolean(), capacity: Type.Boolean(),
}, { additionalProperties: false });
const arrival = Type.Object({
  registration: text, driver: text, licence: text, licenceUntil: text, registrationRecord: text,
  insurance: text, insuranceUntil: text, pollution: text, pollutionUntil: text,
  load: text, rating: text, notes, checks: checklist,
}, { additionalProperties: false });
const draft = Type.Object({
  plantId: uuidSchema, workIds: Type.Array(uuidSchema, { maxItems: 30, uniqueItems: true }),
  areaIds: Type.Optional(Type.Array(uuidSchema, { uniqueItems: true })),
  purpose: notes, vehicleType: text, contractorId: Type.Union([uuidSchema, Type.Literal("")]),
  securityId: Type.Union([uuidSchema, Type.Literal("")]), arrival,
}, { additionalProperties: false });
export type VehicleDraft = Static<typeof draft>;
const work = Type.Object({
  id: uuidSchema, revision: Type.Integer(), areaId: uuidSchema, number: text, description: notes,
  area: text, status: permitStatus, start: Type.String(), finish: Type.String(),
});
type Work = Static<typeof work>;
const windowSchema = Type.Object({ start: Type.String(), finish: Type.String() });
export type VehicleSnapshot = {
  works: Work[];
  window: Static<typeof windowSchema>;
  plantName: string;
  zone: string;
  contractorName: string;
  securityName: string;
  safetyName: string;
  liftingRequired?: boolean;
};
const rowSchema = Type.Object({
  id: uuidSchema, number: text, status: vehiclePermitStatus, title: notes, plant: text, zone: text,
  registration: text, workCount: Type.Integer(), window: Type.Optional(windowSchema),
  action: Type.Optional(Type.Union([Type.Literal("verify"), Type.Literal("approve"), Type.Literal("admit")])),
  canCancel: Type.Boolean(), admissionBlocked: Type.Optional(Type.Boolean()),
  interventionActions: Type.Array(interventionAction),
  gateDispositionPending: Type.Boolean(),
});
const detail = Type.Object({
  ...rowSchema.properties, version: Type.Integer(), requester: Type.Boolean(), employeeId: uuidSchema,
  content: Type.Optional(draft), works: Type.Array(Type.Object({ ...work.properties, canOpen: Type.Boolean() })), contractor: text, security: text, safety: text,
  decisions: Type.Array(Type.Object({
    action, actorName: text, at: Type.String(), reason: notes,
    intervention: Type.Optional(Type.Object({
      roleName: Type.String(), photo: Type.Optional(photoSchema), photoUnavailable: Type.Boolean(),
    })),
  })),
  elapsed: Type.Boolean(), liftingRequired: Type.Boolean(), workInterrupted: Type.Boolean(),
});
type RecordRow = typeof vehiclePermits.$inferSelect;
export type VehicleRecord = RecordRow & { gateDispositionPending: boolean; wasInterrupted: boolean };
type Grants = Awaited<ReturnType<typeof activePermitGrants>>;
const failure = { 400: problemResponse, 401: problemResponse, 403: problemResponse, 404: problemResponse, 409: problemResponse, 413: problemResponse, 503: problemResponse };
const unavailable = () => new Problem(404, "VEHICLE_UNAVAILABLE", "This vehicle permit is unavailable in your workspace");
const invalid = (title: string) => new Problem(409, "VEHICLE_PREREQUISITE", title);
const gatePermission = "permit.vehicle_gate";
const on = (grant: Grants[number], permission: string) => grant.role.permissions.includes(permission);
async function plantsFor(db: Reader, access: PermitAccess, grants: Grants) {
  return db.select({ id: organizationUnits.id, name: organizationUnits.name, zone: organizationUnits.timeZone })
    .from(organizationUnits).where(and(
      eq(organizationUnits.companyId, access.company.id),
      eq(organizationUnits.levelId, access.company.hierarchyLevels?.plantId ?? access.company.id),
      inArray(organizationUnits.id, [...new Set(grants.filter(({ role }) => role.permissions.includes("permit.create"))
        .map(({ plantId }) => plantId))]),
    )).orderBy(organizationUnits.name);
}

export async function currentWork(db: Reader, plantId: string, options: { ids?: string[]; after?: Date } = {}) {
  const rev = dailyPermitRevisions;
  const latest = db.selectDistinctOn([rev.permitId], {
    id: rev.permitId, revision: rev.revision, areaId: rev.areaId, startsAt: rev.startsAt,
    finishesAt: rev.finishesAt, status: rev.status, snapshot: rev.snapshot, safetyId: rev.safetyId,
  }).from(rev).innerJoin(permitAreas, eq(permitAreas.id, rev.areaId))
    .where(options.ids ? inArray(rev.permitId, options.ids) : undefined)
    .orderBy(rev.permitId, desc(rev.revision)).as("vehicle_latest_work");
  const found = await db.select({ entry: { id: latest.id, revision: latest.revision, areaId: latest.areaId, snapshot: latest.snapshot, status: latest.status, startsAt: latest.startsAt, finishesAt: latest.finishesAt, safetyId: latest.safetyId }, number: dailyPermitNumbers.number, vehicleId: vehicleWorkLinks.vehicleId })
    .from(latest).innerJoin(permitAreas, eq(permitAreas.id, latest.areaId))
    .innerJoin(dailyPermitNumbers, eq(dailyPermitNumbers.permitId, latest.id))
    .leftJoin(vehicleWorkLinks, and(eq(vehicleWorkLinks.workId, latest.id), isNull(vehicleWorkLinks.releasedAt)))
    .where(and(eq(permitAreas.plantId, plantId), options.after ? gt(latest.finishesAt, options.after) : undefined))
    .orderBy(latest.startsAt, latest.id);
  return found.map(({ entry, number, vehicleId }) => ({
    work: {
      id: entry.id, revision: entry.revision, areaId: entry.areaId, number: permitNumber(number),
      area: entry.snapshot.areaName, description: entry.snapshot.content.description,
      status: entry.status, start: entry.startsAt.toISOString(), finish: entry.finishesAt.toISOString(),
    },
    flag: entry.snapshot.content.externalVehicleRequired === true,
    lifting: entry.snapshot.content.activities.includes("lifting"),
    assignee: entry.snapshot.content.employeeId,
    safetyId: entry.safetyId,
    vehicleId,
  }));
}

export function officers(grants: Grants, plant: string, requester: string) {
  return [...new Map(grants.filter(({ assignment, plantId, employee, role }) =>
    plantId === plant && assignment.areaId === plant && employee.id !== requester &&
    role.permissions.includes(gatePermission),
  ).map(({ employee }) => [employee.id, { id: employee.id, name: employee.name }])).values()]
    .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}

function coversAssignedSafety(row: RecordRow, actor: string, grants: Grants) {
  if (row.safetyId !== actor || !row.snapshot) return false;
  const scope = approvalCoverage(grants);
  return row.snapshot.works.every(({ areaId }) => scope.safety.has(areaId + ":" + actor));
}

export function nextAction(row: RecordRow, access: PermitAccess, grants: Grants) {
  const actor = access.member.id;
  if (actor === row.requesterId || !row.snapshot || Date.parse(row.snapshot.window.finish) <= access.now.getTime()) return;
  const gate = officers(grants, row.plantId, row.requesterId).some(({ id }) => id === actor);
  if (row.status === "security" && row.securityId === actor && gate) return "verify" as const;
  if (row.status === "safety" && coversAssignedSafety(row, actor, grants)) return "approve" as const;
  if (row.status === "ready" && gate && actor !== row.safetyId) return "admit" as const;
}

export function canCancelArrival(row: RecordRow, access: PermitAccess, grants: Grants) {
  return row.status === "security" && row.securityId === access.member.id &&
    officers(grants, row.plantId, row.requesterId).some(({ id }) => id === row.securityId);
}

const interventionStatuses: VehicleStatus[] = ["ready", "admitted", "held", "revoked", "cancelled"];

export function vehicleInterventionGrants(row: RecordRow, grants: Grants): Grants {
  if (!row.snapshot?.works.length) return [];
  const coverage = interventionCoverage(grants);
  const plantGrant = coverage.plant.find(({ plantId }) => plantId === row.plantId);
  if (plantGrant) return [plantGrant];
  const areas = new Set(row.snapshot.works.map(({ areaId }) => areaId));
  const areaGrants = coverage.area.filter(({ assignment, plantId }) =>
    plantId === row.plantId && areas.has(assignment.areaId));
  return new Set(areaGrants.map(({ assignment }) => assignment.areaId)).size === areas.size ? areaGrants : [];
}

export function interventionActions(row: VehicleRecord, access: PermitAccess, grants: Grants): InterventionAction[] {
  const scope = vehicleInterventionGrants(row, grants);
  if (!scope.length) return [];
  if (row.status === "ready" || row.status === "admitted") return ["hold"];
  if (row.status === "held") return ["reject", "cancel"];
  if (row.gateDispositionPending && officers(grants, row.plantId, row.requesterId).some(({ id }) => id === access.member.id))
    return ["disposition"];
  return [];
}

export function canRead(row: VehicleRecord, access: PermitAccess, grants: Grants) {
  const actor = access.member.id;
  if (row.requesterId === actor && grants.some(({ plantId }) => plantId === row.plantId)) return true;
  if (!row.snapshot) return false;
  if ((row.status === "ready" || row.status === "admitted" || row.wasInterrupted) &&
      vehicleInterventionGrants(row, grants).length) return true;
  if (row.status !== "security" && coversAssignedSafety(row, actor, grants)) return true;
  if (nextAction(row, access, grants)) return true;
  if (officers(grants, row.plantId, row.requesterId).some(({ id }) => id === actor)) return true;
  return row.snapshot.works.some(({ areaId }) => grants.some((grant) =>
    grant.assignment.areaId === areaId && on(grant, "permit.view")));
}

type Linked = Awaited<ReturnType<typeof currentWork>>;

// Resolve all candidate admissions for a list in one lookup per plant.
export async function admissionWork(db: Reader, rows: RecordRow[], access: PermitAccess, grants: Grants) {
  const plants = new Map<string, string[]>();
  for (const row of rows) {
    if (nextAction(row, access, grants) !== "admit") continue;
    const ids = plants.get(row.plantId) ?? [];
    ids.push(...row.content.workIds);
    plants.set(row.plantId, ids);
  }
  const links = new Map<string, Linked>();
  for (const [plant, ids] of plants) {
    for (const item of await currentWork(db, plant, { ids })) {
      if (!item.vehicleId) continue;
      const works = links.get(item.vehicleId) ?? [];
      works.push(item);
      links.set(item.vehicleId, works);
    }
  }
  return links;
}

export function admissionState(row: RecordRow, access: PermitAccess, linked: Linked) {
  const window = row.snapshot!.window;
  if (Date.parse(window.start) > access.now.getTime()) return "future";
  return Date.parse(window.finish) <= access.licenseEnds.getTime() && linkedWorkMatches(row, linked, access.now, true)
    ? "available" : "blocked";
}

export function vehicleGateCutoff(snapshot: VehicleSnapshot) {
  return Math.min(Date.parse(snapshot.window.finish), ...snapshot.works.map(work => Date.parse(work.finish)));
}

export function vehicleAdmissionRecheckAt(row: RecordRow, access: PermitAccess, grants: Grants) {
  if (!row.snapshot || nextAction(row, access, grants) !== "admit") return;
  const now = access.now.getTime();
  const start = Date.parse(row.snapshot.window.start);
  if (start > now) return start;
  const cutoff = vehicleGateCutoff(row.snapshot);
  // After the earliest linked finish, the permit moves to blocked until the entry window ends.
  const boundary = cutoff > now ? cutoff : Date.parse(row.snapshot.window.finish);
  return boundary > now ? boundary : undefined;
}

function summarize(row: VehicleRecord, access: PermitAccess | undefined, grants: Grants, linked: Linked) {
  const action = access && nextAction(row, access, grants);
  const admission = access && action === "admit" ? admissionState(row, access, linked) : undefined;
  return {
    id: row.id, number: row.status === "draft" ? "Draft" : vehiclePermitNumber(row.number),
    status: row.status, title: row.content.purpose || "Vehicle Entry Permit",
    plant: row.snapshot?.plantName ?? "", zone: row.snapshot?.zone ?? "",
    registration: row.content.arrival.registration, workCount: row.content.workIds.length,
    window: row.snapshot?.window, action: admission && admission !== "available" ? undefined : action,
    admissionBlocked: admission === "blocked" || undefined,
    canCancel: !!access && canCancelArrival(row, access, grants),
    interventionActions: access ? interventionActions(row, access, grants) : [],
    gateDispositionPending: row.gateDispositionPending,
  };
}

export async function findVehicle(db: Reader, companyId: string, id: string) {
  const [found] = await db.select({ row: vehiclePermits, gateDispositionPending: gateDispositionPending(db), wasInterrupted: wasVehicleInterrupted(db) }).from(vehiclePermits)
    .innerJoin(organizationUnits, eq(organizationUnits.id, vehiclePermits.plantId))
    .where(and(eq(vehiclePermits.id, id), eq(organizationUnits.companyId, companyId)));
  return found && { ...found.row, gateDispositionPending: found.gateDispositionPending, wasInterrupted: found.wasInterrupted };
}

export async function linkedVehicleForWork(db: Reader, workId: string, revision: number) {
  if (!vehiclePilotEnabled()) return;
  const [linked] = await db.select({ id: vehiclePermits.id, number: vehiclePermits.number, status: vehiclePermits.status })
    .from(vehicleWorkLinks).innerJoin(vehiclePermits, eq(vehicleWorkLinks.vehicleId, vehiclePermits.id))
    .where(and(eq(vehicleWorkLinks.workId, workId), or(
      isNull(vehicleWorkLinks.releasedAt),
      and(matchesLinkedRevision(workId, revision), wasVehicleInterrupted(db)),
    )))
    .orderBy(sql`${vehicleWorkLinks.releasedAt} desc nulls first`).limit(1);
  return linked && { ...linked, number: vehiclePermitNumber(linked.number) };
}
export const linkedVehicleSchema = Type.Object({ id: uuidSchema, number: text, status: vehiclePermitStatus });

export const vehicleQueueSummary = Type.Object({
  ...rowSchema.properties,
  contractor: Type.String(),
  elapsed: Type.Boolean(),
  reviewedAt: Type.Optional(Type.String()),
});

type VehicleQueueCriteria = {
  queue: "my-requests" | "my-work" | "register" | "company-register";
  q?: string; plantId?: string; areaId?: string; status?: string;
  contractor?: string; from?: string; through?: string;
};

type VehicleQueueResult = {
  entry: ReturnType<typeof summarize>;
  updatedAt: Date;
  reviewedAt?: Date;
  elapsed: boolean;
  contractor: string;
};

export async function listVehicleQueue(
  db: Reader, viewer: PermitAccess | CompanyPermitAccess, grants: Grants, query: VehicleQueueCriteria,
) {
  const { queue, q, plantId, areaId, status: filter, contractor, from, through } = query;
  const access = "member" in viewer ? viewer : undefined;
  const actor = "member" in viewer ? viewer.member.id : viewer.employeeId;
  const now = viewer.now;
  const found = await db.select({ row: vehiclePermits, gateDispositionPending: gateDispositionPending(db), wasInterrupted: wasVehicleInterrupted(db) }).from(vehiclePermits)
    .innerJoin(organizationUnits, eq(organizationUnits.id, vehiclePermits.plantId))
    .where(and(eq(organizationUnits.companyId, viewer.company.id),
      queue === "my-requests" ? eq(vehiclePermits.requesterId, actor) : undefined,
      queue === "register" ? inArray(vehiclePermits.status, [...interventionStatuses, "rejected"]) : undefined,
      !access ? sql`${vehiclePermits.status} <> 'draft'` : undefined))
    .orderBy(desc(vehiclePermits.updatedAt), vehiclePermits.id);
  const decisions = queue === "my-work" ? await db.select({
    id: vehicleEvents.vehicleId,
    at: sql<Date>`max(${vehicleEvents.occurredAt})`.mapWith(vehicleEvents.occurredAt),
  }).from(vehicleEvents)
    .where(and(eq(vehicleEvents.actorId, actor), inArray(vehicleEvents.action, ["verify","approve","admit","reject","cancel","hold","disposition"])))
    .groupBy(vehicleEvents.vehicleId) : [];
  const links = access ? await admissionWork(db, found.map(item => item.row), access, grants) : undefined;
  const reviewed = new Map(decisions.map(({ id, at }) => [id, at]));
  let recheckAt = Infinity;
  const rows: VehicleQueueResult[] = [];
  const history: VehicleQueueResult[] = [];
  const plants = new Map<string, string>();
  const areas = new Map<string, { id: string; name: string; plantId: string }>();
  const areaGrants = new Set(grants.map(({ assignment }) => assignment.areaId));
  const lower = q?.trim().toLowerCase();
  for (const { row: permit, gateDispositionPending, wasInterrupted } of found) {
    const row = { ...permit, gateDispositionPending, wasInterrupted };
    if (access && !canRead(row, access, grants)) continue;
    const entry = summarize(row, access, grants, links?.get(row.id) ?? []);
    const active = queue !== "my-work" || entry.action || entry.admissionBlocked || entry.canCancel ||
      (entry.status === "held" && entry.interventionActions.length) || entry.interventionActions.includes("disposition");
    const reviewedAt = reviewed.get(row.id);
    const admissionRecheck = access && vehicleAdmissionRecheckAt(row, access, grants);
    if (!active && !reviewedAt && !admissionRecheck) continue;
    if (active || reviewedAt) {
      if (entry.plant) plants.set(row.plantId, entry.plant);
      for (const work of row.snapshot?.works ?? []) {
        if (!access || entry.action || areaGrants.has(work.areaId))
          areas.set(work.areaId, { id: work.areaId, name: work.area, plantId: row.plantId });
      }
    }
    if (plantId && row.plantId !== plantId) continue;
    if (areaId && !row.snapshot?.works.some((item) => item.areaId === areaId)) continue;
    if (contractor && !row.snapshot?.contractorName.toLowerCase().includes(contractor.toLowerCase())) continue;
    if (lower && ![entry.number, entry.title, entry.registration].some((value) => value.toLowerCase().includes(lower))) continue;
    if (filter === "area_owner" || filter === "returned") continue;
    if (filter === "held" && entry.status !== "held") continue;
    if (filter === "revoked" && entry.status !== "revoked") continue;
    if (filter === "closed" && (entry.status !== "cancelled" || entry.gateDispositionPending)) continue;
    if (filter === "pending" && !["security", "safety"].includes(entry.status)) continue;
    if (filter === "safety" && entry.status !== "safety") continue;
    if (filter === "rejected" && entry.status !== "rejected" && entry.status !== "revoked") continue;
    if (filter === "cancelled" && entry.status !== "cancelled") continue;
    if (filter === "open" && !["ready", "admitted", "held"].includes(entry.status) && !entry.gateDispositionPending) continue;
    if (filter === "issued" && !["ready", "admitted"].includes(entry.status) && !row.wasInterrupted) continue;
    if (filter === "elapsed" && !["ready", "admitted"].includes(entry.status)) continue;
    const zone = entry.zone ? new Intl.DateTimeFormat("sv-SE", { timeZone: entry.zone, dateStyle: "short" }) : undefined;
    if (from && (!entry.window || !zone || zone.format(new Date(entry.window.finish)) < from)) continue;
    if (through && (!entry.window || !zone || zone.format(new Date(entry.window.start)) > through)) continue;
    const finish = entry.window ? Date.parse(entry.window.finish) : undefined;
    if (filter === "elapsed") {
      if (finish === undefined) continue;
      if (finish > now.getTime()) {
        recheckAt = Math.min(recheckAt, finish);
        continue;
      }
    }
    if (admissionRecheck) recheckAt = Math.min(recheckAt, admissionRecheck);
    if (!active && !reviewedAt) continue;
    const result = {
      entry, updatedAt: row.updatedAt, reviewedAt,
      elapsed: finish !== undefined && finish <= now.getTime(),
      contractor: row.snapshot?.contractorName ?? "",
    };
    if (active) rows.push(result);
    else history.push(result);
  }
  return { rows, history, recheckAt, plants: [...plants].map(([id, name]) => ({ id, name })), areas: [...areas.values()] };
}

function checkArrival(payload: VehicleDraft["arrival"], { window, zone, liftingRequired }: VehicleSnapshot) {
  const endDay = new Intl.DateTimeFormat("sv-SE", { timeZone: zone, dateStyle: "short" }).format(new Date(Date.parse(window.finish) - 1));
  const validThrough = (day: string) => /^\d{4}-\d{2}-\d{2}$/.test(day) &&
    Number.isFinite(Date.parse(day)) && new Date(day).toISOString().slice(0, 10) === day && day >= endDay;
  if (![payload.registration, payload.driver, payload.licence, payload.registrationRecord, payload.insurance].every((value) => value.trim()) ||
    !validThrough(payload.licenceUntil) || !validThrough(payload.insuranceUntil) ||
    ((payload.pollution || payload.pollutionUntil) && (!payload.pollution.trim() || !validThrough(payload.pollutionUntil))))
    throw invalid("Confirm the vehicle, driver, registration and applicable documents through the entry window");
  const { checks } = payload;
  if (!checks.identity || !checks.documents || !checks.condition)
    throw invalid("Complete the applicable gate checks before sending to Safety");
  if (liftingRequired || checks.lifting) {
    const validWeight = (value: string) => /^\d+(\.\d+)?$/.test(value.trim()) &&
      Number.isFinite(Number(value)) && Number(value) > 0;
    if (!checks.lifting || !checks.capacity || !validWeight(payload.load) || !validWeight(payload.rating) ||
        Number(payload.rating) <= Number(payload.load))
      throw invalid("Confirm the lifting check and enter a rating in kg above the planned load");
  }
}

export function linkedWorkMatches(record: RecordRow, found: Awaited<ReturnType<typeof currentWork>>, now: Date, admission: boolean) {
  const works = record.snapshot?.works;
  return !!works?.length && found.length === works.length && works.every(work => found.some(item =>
    item.flag && item.vehicleId === record.id && item.work.id === work.id &&
    item.work.revision === work.revision && item.work.start === work.start && item.work.finish === work.finish &&
    (admission ? item.work.status === "approved" && Date.parse(item.work.finish) > now.getTime() :
      ["area_owner", "safety", "approved"].includes(item.work.status))));
}

async function verifyWork(db: Reader, record: RecordRow, access: PermitAccess, admission: boolean) {
  const found = await currentWork(db, record.plantId, { ids: record.content.workIds });
  if (!linkedWorkMatches(record, found, access.now, admission)) {
    throw invalid(admission
      ? "All linked Daily Work Permits must be issued, current and match the verified work window"
      : "Linked work changed. Reject this submission with a reason and submit a new vehicle permit for the revised work");
  }
}

export function registerVehicleEntries(app: FastifyInstance, db: Database, authorize: AuthorizePermitAccess, authorizeCompany: AuthorizeCompanyPermitAccess) {
  const routes = app.withTypeProvider<TypeBoxTypeProvider>();
  const params = Type.Object({ id: uuidSchema });
  const available = () => { if (!vehiclePilotEnabled()) throw unavailable(); };

  routes.get("/api/vehicle-permits/options", {
    schema: { operationId: "vehicleEntryOptions", querystring: Type.Object({ plantId: Type.Optional(uuidSchema) }),
      response: { 200: Type.Object({
        plants: Type.Array(Type.Object({ ...choice.properties, zone: Type.Union([text, Type.Null()]) })),
        areas: Type.Array(Type.Object({ ...choice.properties, plantId: uuidSchema })),
        security: Type.Array(choice), contractors: Type.Array(choice), works: Type.Array(work),
      }), ...failure } },
  }, async (request) => {
    available();
    const access = await authorize(db, request);
    const grants = await activePermitGrants(db, access, access.member.id);
    const [plants, areas] = await Promise.all([
      plantsFor(db, access, grants),
      db.select({ id: permitAreas.id, name: permitAreas.name, plantId: permitAreas.plantId })
        .from(permitAreas)
        .where(inArray(permitAreas.id, [...new Set(grants.filter((grant) => on(grant, "permit.create"))
          .map(({ assignment }) => assignment.areaId))]))
        .orderBy(permitAreas.name, permitAreas.id),
    ]);
    const { plantId } = request.query;
    if (!plantId) return { plants, areas, security: [], contractors: [], works: [] };
    if (!plants.some(({ id }) => id === plantId)) throw unavailable();
    const [allGrants, vendors, linked] = await Promise.all([
      activePermitGrants(db, access),
      db.select({ id: contractors.id, name: contractors.name }).from(contractors)
        .where(and(eq(contractors.companyId, access.company.id), eq(contractors.active, true))).orderBy(contractors.name),
      currentWork(db, plantId, { after: access.now }),
    ]);
    return { plants, areas, security: officers(allGrants, plantId, access.member.id), contractors: vendors,
      works: linked.filter((item) => item.flag && !item.vehicleId && ["area_owner", "safety", "approved"].includes(item.work.status) &&
        grants.some((grant) => grant.assignment.areaId === item.work.areaId && on(grant, "permit.create"))).map((item) => item.work) };
  });

  const scope = Type.Optional(Type.Literal("company-register"));
  routes.get("/api/vehicle-permits", {
    schema: { operationId: "listVehicleEntries", querystring: Type.Object({
      queue: Type.Union(["my-requests", "my-work", "register", "company-register"].map((value) => Type.Literal(value))),
      q: Type.Optional(Type.String({ maxLength: 160 })), plantId: Type.Optional(uuidSchema), areaId: Type.Optional(uuidSchema),
      status: Type.Optional(Type.String({ maxLength: 30 })), contractor: Type.Optional(Type.String({ maxLength: 160 })),
      from: Type.Optional(Type.String({ format: "date" })), through: Type.Optional(Type.String({ format: "date" })),
      page: Type.Optional(Type.String({ pattern: "^[1-9][0-9]{0,5}$" })),
    }), response: { 200: Type.Object({ employeeId: uuidSchema, rows: Type.Array(rowSchema),
      history: Type.Array(rowSchema), hasMore: Type.Boolean() }), ...failure } },
  }, async (request) => {
    available();
    const { queue, page = 1 } = request.query;
    const viewer = queue === "company-register" ? await authorizeCompany(db, request) : await authorize(db, request);
    const employeeId = "member" in viewer ? viewer.member.id : viewer.employeeId;
    const grants = "member" in viewer ? await activePermitGrants(db, viewer, employeeId) : [];
    const { rows, history } = await listVehicleQueue(db, viewer, grants, request.query);
    const end = Number(page) * 8;
    return { employeeId, rows: rows.slice(end - 8, end).map(({ entry }) => entry),
      history: history.slice(end - 8, end).map(({ entry }) => entry), hasMore: rows.length > end || history.length > end };
  });

  routes.get("/api/vehicle-permits/:id", {
    schema: { operationId: "readVehicleEntry", params, querystring: Type.Object({ scope }), response: { 200: detail, ...failure } },
  }, (request, reply) => db.transaction(async (db) => {
    available();
    const company = request.query.scope ? await authorizeCompany(db, request) : undefined;
    const access = company ? undefined : await authorize(db, request);
    const actor = access?.member.id ?? company!.employeeId;
    const grants = access ? await activePermitGrants(db, access, actor) : [];
    const row = await findVehicle(db, (access ?? company!).company.id, request.params.id);
    if (!row || (access ? !canRead(row, access, grants) : row.status === "draft")) throw unavailable();
    if (access) {
      const recheckAt = vehicleAdmissionRecheckAt(row, access, grants);
      if (recheckAt) reply.header("x-ptw-permit-recheck-in", String(Math.ceil(recheckAt - access.now.getTime())));
    }
    const requester = actor === row.requesterId;
    const events = await db.select().from(vehicleEvents).where(eq(vehicleEvents.vehicleId, row.id)).orderBy(vehicleEvents.version);
    const linked = row.snapshot ? await currentWork(db, row.plantId, { ids: row.content.workIds }) : [];
    const summary = summarize(row, access, grants, linked);
    const action = summary.action;
    const decisions = await Promise.all(events.filter(({ action }) => action !== "save" && action !== "submit")
      .map(async (event) => {
        let photo: string | undefined;
        let photoUnavailable = false;
        if (event.intervention?.photo) {
          try {
            photo = await loadPhoto(row.id, event.intervention.photo, "vehicle-intervention");
          } catch {
            photoUnavailable = true;
          }
        }
        return {
          action: event.action, actorName: event.actorName, at: event.occurredAt.toISOString(), reason: event.reason,
          intervention: event.intervention ? { roleName: event.intervention.roleName, photo, photoUnavailable } : undefined,
        };
      }));
    const interventionScope = !!access && (row.status === "ready" || row.status === "admitted" || row.wasInterrupted) &&
      vehicleInterventionGrants(row, grants).length > 0;
    return {
      ...summary, version: row.version, requester, employeeId: actor,
      content: (requester && row.status === "draft") || action ? row.content : undefined,
      works: (row.snapshot?.works ?? []).flatMap((work) => {
        const current = linked.find((item) => item.work.id === work.id)?.work.status;
        const canOpen = !!company || (interventionScope && current && issuedPermitStatuses.some((status) => status === current)) || grants.some((grant) => grant.assignment.areaId === work.areaId &&
          (on(grant, "permit.view") || on(grant, "permit.create")));
        return canOpen || action || interventionScope ? [{ ...work, canOpen, status: current ?? work.status }] : [];
      }),
      contractor: row.snapshot?.contractorName ?? "", security: row.snapshot?.securityName ?? "", safety: row.snapshot?.safetyName ?? "",
      elapsed: !!row.snapshot && Date.parse(row.snapshot.window.finish) <= (access ?? company!).now.getTime(),
      liftingRequired: row.snapshot?.liftingRequired ?? false,
      workInterrupted: linked.some(({ work }) => ["held", "legacy_hold", "revoked", "cancelled"].includes(work.status)),
      decisions,
    };
  }, { isolationLevel: "repeatable read", accessMode: "read only" }));

  routes.post("/api/vehicle-permits/:id/actions", {
    bodyLimit: 1550000,
    schema: { operationId: "actOnVehicleEntry", params, body: Type.Object({
      operationId: uuidSchema, version: Type.Integer({ minimum: 0 }), action,
      draft: Type.Optional(draft), arrival: Type.Optional(arrival), reason: Type.Optional(notes), photo: Type.Optional(photoSchema),
    }, { additionalProperties: false }), response: { 200: Type.Object({ id: uuidSchema, version: Type.Integer(), status: vehiclePermitStatus }), ...failure } },
  }, (request) => db.transaction(async (tx) => {
    available();
    await lockInstallation(tx);
    const access = await authorize(tx, request);
    const { id } = request.params;
    const { operationId, version, action, draft, arrival, reason = "", photo } = request.body;
    const actor = access.member.id;
    const grants = await activePermitGrants(tx, access, actor);
    const row = await findVehicle(tx, access.company.id, id);
    if (row && !canRead(row, access, grants)) throw unavailable();
    const digest = createHash("sha256").update(JSON.stringify(request.body)).digest("hex");
    const [receipt] = await tx.select().from(vehicleEvents).where(eq(vehicleEvents.operationId, operationId));
    if (receipt) {
      if (!row || receipt.vehicleId !== id || receipt.actorId !== actor || receipt.digest !== digest)
        throw invalid("This operation ID is already in use");
      if (receipt.intervention && (!vehicleInterventionGrants(row, grants).length ||
          (action === "disposition" && !officers(grants, row.plantId, row.requesterId).some(({ id }) => id === actor))))
        throw new Problem(403, "VEHICLE_INTERVENTION_FORBIDDEN", "This decision requires active intervention coverage.");
      return { id, version: row.version, status: row.status };
    }
    if ((row?.version ?? 0) !== version) throw invalid("The vehicle permit changed. Reload it and try again");
    const terminal = action === "reject" || action === "cancel";
    const isIntervention = action === "hold" || action === "disposition" ||
      (terminal && row && (row.status === "ready" || row.status === "admitted" || row.wasInterrupted));
    if (photo && (!isIntervention || !terminal))
      throw new Problem(400, "VEHICLE_ISSUE_PHOTO", "Attach the issue photo with the rejection or cancellation.");
    let next: Partial<typeof vehiclePermits.$inferInsert>;
    let intervention: typeof vehicleEvents.$inferInsert["intervention"];
    let occurredAt = access.now;
    if (isIntervention) {
      if (!row) throw unavailable();
      if (!vehicleInterventionGrants(row, grants).length ||
          (action === "disposition" && !officers(grants, row.plantId, row.requesterId).some(({ id }) => id === actor)))
        throw new Problem(403, "VEHICLE_INTERVENTION_FORBIDDEN", "This action requires active intervention coverage.");
      if (!interventionActions(row, access, grants).some((allowed) => allowed === action))
        throw invalid(terminal && (row.status === "ready" || row.status === "admitted")
          ? "Place the approved vehicle permit on hold before rejecting or cancelling it."
          : "This intervention is unavailable at the current vehicle permit stage.");
      if ((terminal || action === "disposition") && !reason.trim())
        throw new Problem(400, "VEHICLE_INTERVENTION_REASON", "Record the reason or gate disposition.");
      if (terminal && !photo)
        throw new Problem(400, "VEHICLE_ISSUE_PHOTO", "Capture a current photo of the issue.");
      const storedPhoto = photo && await storePhoto(id, photo, "vehicle-intervention");
      const signingAccess = await authorize(tx, request);
      const signingGrants = await activePermitGrants(tx, signingAccess, signingAccess.member.id);
      if (!interventionActions(row, signingAccess, signingGrants).some((allowed) => allowed === action))
        throw new Problem(403, "VEHICLE_INTERVENTION_FORBIDDEN", "This action requires active intervention coverage.");
      const usedGrants = vehicleInterventionGrants(row, signingGrants);
      intervention = {
        roleName: [...new Set(usedGrants.map(({ role }) => role.name))].join(", "),
        grantIds: usedGrants.map(({ assignment }) => assignment.id),
        photo: storedPhoto || undefined,
      };
      occurredAt = signingAccess.now;
      next = action === "hold" ? { status: "held" }
        : terminal ? { status: action === "reject" ? "revoked" : "cancelled" } : {};
      if (action === "disposition" || (terminal && !row.gateDispositionPending))
        await tx.update(vehicleWorkLinks).set({ releasedAt: occurredAt })
          .where(and(eq(vehicleWorkLinks.vehicleId, id), isNull(vehicleWorkLinks.releasedAt)));
    } else if (action === "save" || action === "submit") {
      if ((row && (row.status !== "draft" || row.requesterId !== actor)) || !draft) throw unavailable();
      const plant = (await plantsFor(tx, access, grants)).find(({ id }) => id === draft.plantId);
      if (!plant?.zone) throw unavailable();
      const areas = draft.areaIds;
      if (areas && (!areas.length || areas.some((areaId) => !grants.some((grant) =>
        grant.plantId === plant.id && grant.assignment.areaId === areaId && on(grant, "permit.create")))))
        throw invalid("Select areas you can request permits for in the same plant");
      next = { plantId: draft.plantId, content: draft, status: "draft" };
      if (action === "submit") {
        if (!draft.purpose.trim() || !draft.vehicleType.trim() || !draft.workIds.length)
          throw invalid("Enter the purpose and vehicle type, then select at least one Daily Work Permit");
        const ownsScope = (areaId: string) => grants.some((grant) => grant.assignment.areaId === areaId &&
          on(grant, "permit.create") && on(grant, "permit.submit"));
        const found = await currentWork(tx, draft.plantId, { ids: draft.workIds, after: access.now });
        if (found.length !== draft.workIds.length || found.some((item) => !item.flag || !ownsScope(item.work.areaId) ||
          (areas && !areas.includes(item.work.areaId)) ||
          !["area_owner", "safety", "approved"].includes(item.work.status))) throw invalid("Select available Daily Work Permits in your plant scope");
        const conflict = found.find(({ vehicleId }) => vehicleId);
        if (conflict) throw invalid(conflict.work.number + " is already linked to a vehicle permit");
        const allGrants = await activePermitGrants(tx, access);
        const security = officers(allGrants, draft.plantId, actor).find(({ id }) => id === draft.securityId);
        if (!security) throw invalid("Choose an eligible Security officer for this plant");
        const coverage = approvalCoverage(allGrants);
        const safety = allGrants.map(({ employee }) => employee)
          .filter(({ id }) => id !== actor && id !== security.id &&
            found.every((item) => item.assignee !== id && coverage.safety.has(item.work.areaId + ":" + id)))
          .sort((a, b) => found.filter((item) => item.safetyId === b.id).length - found.filter((item) => item.safetyId === a.id).length ||
            a.name.localeCompare(b.name) || a.id.localeCompare(b.id))[0];
        if (!safety) throw invalid("One Safety officer needs approval coverage for every linked work area");
        const [vendor] = draft.contractorId ? await tx.select({ name: contractors.name }).from(contractors)
          .where(and(eq(contractors.id, draft.contractorId), eq(contractors.companyId, access.company.id), eq(contractors.active, true))) : [];
        if (draft.contractorId && !vendor) throw invalid("Choose an active contractor");
        const works = found.map((item) => item.work);
        const window = { start: works[0]!.start, finish: works.map((work) => work.finish).sort().at(-1)! };
        if (Date.parse(window.start) < access.licenseStarts.getTime() || Date.parse(window.finish) > access.licenseEnds.getTime())
          throw invalid("The entry window must fit within the active license term");
        next = { ...next, status: "security", securityId: security.id, safetyId: safety.id,
          snapshot: { works, window, plantName: plant.name, zone: plant.zone, contractorName: vendor?.name ?? "",
            securityName: security.name, safetyName: safety.name, liftingRequired: found.some((item) => item.lifting) } };
      }
    } else {
      if (!row) throw unavailable();
      const eligible = nextAction(row, access, grants);
      const allowed = action === "cancel"
        ? canCancelArrival(row, access, grants)
        : !!eligible && (action === eligible || (action === "reject" && eligible !== "admit"));
      if (!allowed)
        throw new Problem(403, "VEHICLE_ACTION_FORBIDDEN", "This action requires the current vehicle assignment and permission");
      if (action === "reject" || action === "cancel") {
        if (!reason.trim()) throw invalid("Record why the vehicle permit cannot proceed");
        await tx.update(vehicleWorkLinks).set({ releasedAt: access.now }).where(eq(vehicleWorkLinks.vehicleId, id));
        next = { status: action === "cancel" ? "cancelled" : "rejected" };
      } else {
        await verifyWork(tx, row, access, action === "admit");
        const { window } = row.snapshot!;
        if (Date.parse(window.finish) > access.licenseEnds.getTime()) throw invalid("The verified window exceeds the active license term");
        if (action === "verify" && !arrival) throw invalid("Complete arrival verification");
        checkArrival(action === "verify" ? arrival! : row.content.arrival, row.snapshot!);
        if (action === "admit" && Date.parse(window.start) > access.now.getTime()) throw invalid("The entry window has not started");
        next = action === "verify" ? { status: "safety", content: { ...row.content, arrival: arrival! } }
          : { status: action === "approve" ? "ready" : "admitted" };
      }
    }
    const nextVersion = version + 1;
    const [written] = row
      ? await tx.update(vehiclePermits).set({ ...next, version: nextVersion, updatedAt: occurredAt })
        .where(eq(vehiclePermits.id, id)).returning()
      : await tx.insert(vehiclePermits).values({ id, requesterId: actor, version: nextVersion, updatedAt: access.now,
        plantId: next.plantId!, content: next.content!, status: next.status!, snapshot: next.snapshot,
        securityId: next.securityId, safetyId: next.safetyId }).returning();
    if (!written) throw unavailable();
    if (action === "submit")
      await tx.insert(vehicleWorkLinks).values(written.content.workIds.map((workId) => ({ vehicleId: id, workId })));
    await tx.insert(vehicleEvents).values({ operationId, vehicleId: id, actorId: actor,
      actorName: access.member.name, action, version: nextVersion, occurredAt, digest, reason: reason.trim(), intervention });
    if (action !== "save") await notifyVehicle(tx, { ...access, now: occurredAt }, written, operationId, action);
    await tx.insert(audit).values({ event: "vehicle_permit." + action, actor: access.member.authUserId ?? actor,
      target: id, occurredAt, detail: {
        version: String(nextVersion), status: written.status, plantId: written.plantId, reason: reason.trim(),
        ...(intervention && { role: intervention.roleName, grantIds: intervention.grantIds.join(","), photo: intervention.photo ?? "" }),
      } });
    return { id, version: nextVersion, status: written.status };
  }));
}
