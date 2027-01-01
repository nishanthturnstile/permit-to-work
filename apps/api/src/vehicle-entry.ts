import { createHash } from "node:crypto";
import { and, desc, eq, gt, inArray, isNull, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import type { TypeBoxTypeProvider } from "@fastify/type-provider-typebox";
import { Type, type Static } from "typebox";
import { lockInstallation, type Database, type Reader } from "./db/database.js";
import { audit, contractors, dailyPermitNumbers, dailyPermitRevisions, organizationUnits, permitAreas, vehicleEvents, vehiclePermits, vehicleWorkLinks } from "./db/schema.js";
import { activePermitGrants, approvalCoverage, type AuthorizeCompanyPermitAccess, type AuthorizePermitAccess, type PermitAccess } from "./daily-permit-access.js";
import { permitNumber, permitStatus } from "./daily-permit-list.js";
import { uuidSchema } from "./license.js";
import { Problem, problemResponse } from "./problems.js";

const status = Type.Union([Type.Literal("draft"), Type.Literal("security"), Type.Literal("safety"), Type.Literal("ready"), Type.Literal("admitted"), Type.Literal("rejected")]);
export type VehicleStatus = Static<typeof status>;
const action = Type.Union([Type.Literal("save"), Type.Literal("submit"), Type.Literal("verify"), Type.Literal("approve"), Type.Literal("admit"), Type.Literal("reject")]);
export type VehicleAction = Static<typeof action>;
const choice = Type.Object({ id: uuidSchema, name: Type.String() });
const text = Type.String({ maxLength: 200 });
const notes = Type.String({ maxLength: 1500 });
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
  id: uuidSchema, number: text, status, title: notes, plant: text, zone: text,
  registration: text, workCount: Type.Integer(), window: Type.Optional(windowSchema),
  action: Type.Optional(Type.Union([Type.Literal("verify"), Type.Literal("approve"), Type.Literal("admit")])),
});
const detail = Type.Object({
  ...rowSchema.properties, version: Type.Integer(), requester: Type.Boolean(), employeeId: uuidSchema,
  content: Type.Optional(draft), works: Type.Array(Type.Object({ ...work.properties, canOpen: Type.Boolean() })), contractor: text, security: text, safety: text,
  decisions: Type.Array(Type.Object({ action, actorName: text, at: Type.String(), reason: notes })),
  elapsed: Type.Boolean(), liftingRequired: Type.Boolean(),
});
type RecordRow = typeof vehiclePermits.$inferSelect;
type Grants = Awaited<ReturnType<typeof activePermitGrants>>;
const failure = { 400: problemResponse, 401: problemResponse, 403: problemResponse, 404: problemResponse, 409: problemResponse, 503: problemResponse };
const unavailable = () => new Problem(404, "VEHICLE_UNAVAILABLE", "This vehicle permit is unavailable in your workspace");
const invalid = (title: string) => new Problem(409, "VEHICLE_PREREQUISITE", title);
const gatePermission = "permit.vehicle_gate";
const on = (grant: Grants[number], permission: string) => grant.role.permissions.includes(permission);
const formatNumber = (number: number) => "VEP-" + String(number).padStart(6, "0");

export function vehiclePilotEnabled() {
  return process.env.PTW_VEHICLE_ENTRIES_ENABLED === "true";
}

async function plantsFor(db: Reader, access: PermitAccess, grants: Grants) {
  return db.select({ id: organizationUnits.id, name: organizationUnits.name, zone: organizationUnits.timeZone })
    .from(organizationUnits).where(and(
      eq(organizationUnits.companyId, access.company.id),
      eq(organizationUnits.levelId, access.company.hierarchyLevels?.plantId ?? access.company.id),
      inArray(organizationUnits.id, [...new Set(grants.filter(({ role }) => role.permissions.includes("permit.create"))
        .map(({ plantId }) => plantId))]),
    )).orderBy(organizationUnits.name);
}

async function currentWork(db: Reader, plantId: string, options: { ids?: string[]; after?: Date } = {}) {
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

function officers(grants: Grants, plant: string, requester: string) {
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

function nextAction(row: RecordRow, access: PermitAccess, grants: Grants) {
  const actor = access.member.id;
  if (actor === row.requesterId || !row.snapshot || Date.parse(row.snapshot.window.finish) <= access.now.getTime()) return;
  const gate = officers(grants, row.plantId, row.requesterId).some(({ id }) => id === actor);
  if (row.status === "security" && row.securityId === actor && gate) return "verify" as const;
  if (row.status === "safety" && coversAssignedSafety(row, actor, grants)) return "approve" as const;
  if (row.status === "ready" && gate && actor !== row.safetyId) return "admit" as const;
}

function canRead(row: RecordRow, access: PermitAccess, grants: Grants) {
  const actor = access.member.id;
  if (row.requesterId === actor && grants.some(({ plantId }) => plantId === row.plantId)) return true;
  if (!row.snapshot) return false;
  if (row.status !== "security" && coversAssignedSafety(row, actor, grants)) return true;
  if (nextAction(row, access, grants)) return true;
  if (officers(grants, row.plantId, row.requesterId).some(({ id }) => id === actor)) return true;
  return row.snapshot.works.some(({ areaId }) => grants.some((grant) =>
    grant.assignment.areaId === areaId && on(grant, "permit.view")));
}

function summarize(row: RecordRow, next?: ReturnType<typeof nextAction>) {
  return {
    id: row.id, number: row.status === "draft" ? "Draft" : formatNumber(row.number),
    status: row.status, title: row.content.purpose || "Vehicle Entry Permit",
    plant: row.snapshot?.plantName ?? "", zone: row.snapshot?.zone ?? "",
    registration: row.content.arrival.registration, workCount: row.content.workIds.length,
    window: row.snapshot?.window, action: next,
  };
}

async function findVehicle(db: Reader, companyId: string, id: string) {
  const [row] = await db.select({ row: vehiclePermits }).from(vehiclePermits)
    .innerJoin(organizationUnits, eq(organizationUnits.id, vehiclePermits.plantId))
    .where(and(eq(vehiclePermits.id, id), eq(organizationUnits.companyId, companyId)));
  return row?.row;
}

export async function linkedVehicleForWork(db: Reader, workId: string) {
  if (!vehiclePilotEnabled()) return;
  const [linked] = await db.select({ id: vehiclePermits.id, number: vehiclePermits.number, status: vehiclePermits.status })
    .from(vehicleWorkLinks).innerJoin(vehiclePermits, eq(vehicleWorkLinks.vehicleId, vehiclePermits.id))
    .where(and(eq(vehicleWorkLinks.workId, workId), isNull(vehicleWorkLinks.releasedAt)));
  return linked && { ...linked, number: formatNumber(linked.number) };
}
export const linkedVehicleSchema = Type.Object({ id: uuidSchema, number: text, status });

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

async function verifyWork(db: Reader, record: RecordRow, access: PermitAccess, admission: boolean) {
  const snapshot = record.snapshot!;
  const found = await currentWork(db, record.plantId, { ids: record.content.workIds });
  if (found.length !== snapshot.works.length || snapshot.works.some((work) => !found.some((item) =>
    item.flag && item.vehicleId === record.id && item.work.id === work.id &&
    item.work.revision === work.revision && item.work.start === work.start && item.work.finish === work.finish &&
    (admission ? item.work.status === "approved" && Date.parse(item.work.finish) > access.now.getTime() :
      ["area_owner", "safety", "approved"].includes(item.work.status))))) {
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
    const { queue, q, plantId, areaId, status: filter, contractor, from, through, page = 1 } = request.query;
    const company = queue === "company-register" ? await authorizeCompany(db, request) : undefined;
    const access = company ? undefined : await authorize(db, request);
    const actor = access?.member.id ?? company!.employeeId;
    const now = access?.now ?? company!.now;
    const grants = access ? await activePermitGrants(db, access, actor) : [];
    const found = await db.select({ row: vehiclePermits }).from(vehiclePermits)
      .innerJoin(organizationUnits, eq(organizationUnits.id, vehiclePermits.plantId))
      .where(and(eq(organizationUnits.companyId, (access ?? company!).company.id),
        plantId ? eq(vehiclePermits.plantId, plantId) : undefined,
        queue === "my-requests" ? eq(vehiclePermits.requesterId, actor) : undefined,
        queue === "register" ? sql`${vehiclePermits.status} in ('ready', 'admitted')` : undefined,
        company ? sql`${vehiclePermits.status} <> 'draft'` : undefined))
      .orderBy(desc(vehiclePermits.updatedAt), vehiclePermits.id);
    const decisions = queue === "my-work" ? await db.select({ id: vehicleEvents.vehicleId }).from(vehicleEvents)
      .where(and(eq(vehicleEvents.actorId, actor), sql`${vehicleEvents.action} in ('verify','approve','admit','reject')`)) : [];
    const reviewed = new Set(decisions.map(({ id }) => id));
    const rows: ReturnType<typeof summarize>[] = [];
    const history: ReturnType<typeof summarize>[] = [];
    const lower = q?.trim().toLowerCase();
    for (const { row } of found) {
      if (access && !canRead(row, access, grants)) continue;
      if (areaId && !row.snapshot?.works.some((item) => item.areaId === areaId)) continue;
      if (contractor && !row.snapshot?.contractorName.toLowerCase().includes(contractor.toLowerCase())) continue;
      const entry = summarize(row, access && nextAction(row, access, grants));
      if (lower && ![entry.number, entry.title, entry.registration].some((value) => value.toLowerCase().includes(lower))) continue;
      if (filter === "closed" || filter === "area_owner" || filter === "returned") continue;
      if (filter === "pending" && !["security", "safety"].includes(entry.status)) continue;
      if (filter === "safety" && entry.status !== "safety") continue;
      if (filter === "rejected" && entry.status !== "rejected") continue;
      if (["open", "issued", "elapsed"].includes(filter ?? "") && !["ready", "admitted"].includes(entry.status)) continue;
      if (filter === "elapsed" && (!entry.window || Date.parse(entry.window.finish) > now.getTime())) continue;
      const zone = entry.zone ? new Intl.DateTimeFormat("sv-SE", { timeZone: entry.zone, dateStyle: "short" }) : undefined;
      if (from && (!entry.window || !zone || zone.format(new Date(entry.window.finish)) < from)) continue;
      if (through && (!entry.window || !zone || zone.format(new Date(entry.window.start)) > through)) continue;
      if (queue !== "my-work" || entry.action) rows.push(entry);
      else if (reviewed.has(row.id)) history.push(entry);
    }
    const end = Number(page) * 8;
    return { employeeId: actor, rows: rows.slice(end - 8, end), history: history.slice(end - 8, end),
      hasMore: rows.length > end || history.length > end };
  });

  routes.get("/api/vehicle-permits/:id", {
    schema: { operationId: "readVehicleEntry", params, querystring: Type.Object({ scope }), response: { 200: detail, ...failure } },
  }, async (request) => {
    available();
    const company = request.query.scope ? await authorizeCompany(db, request) : undefined;
    const access = company ? undefined : await authorize(db, request);
    const actor = access?.member.id ?? company!.employeeId;
    const grants = access ? await activePermitGrants(db, access, actor) : [];
    const row = await findVehicle(db, (access ?? company!).company.id, request.params.id);
    if (!row || (access ? !canRead(row, access, grants) : row.status === "draft")) throw unavailable();
    const action = access && nextAction(row, access, grants);
    const requester = actor === row.requesterId;
    const events = await db.select().from(vehicleEvents).where(eq(vehicleEvents.vehicleId, row.id)).orderBy(vehicleEvents.version);
    const linked = row.snapshot ? await currentWork(db, row.plantId, { ids: row.content.workIds }) : [];
    return {
      ...summarize(row, action), version: row.version, requester, employeeId: actor,
      content: (requester && row.status === "draft") || action ? row.content : undefined,
      works: (row.snapshot?.works ?? []).flatMap((work) => {
        const canOpen = !!company || grants.some((grant) => grant.assignment.areaId === work.areaId &&
          (on(grant, "permit.view") || on(grant, "permit.create")));
        return canOpen || action ? [{ ...work, canOpen,
          status: linked.find((item) => item.work.id === work.id)?.work.status ?? work.status }] : [];
      }),
      contractor: row.snapshot?.contractorName ?? "", security: row.snapshot?.securityName ?? "", safety: row.snapshot?.safetyName ?? "",
      elapsed: !!row.snapshot && Date.parse(row.snapshot.window.finish) <= (access ?? company!).now.getTime(),
      liftingRequired: row.snapshot?.liftingRequired ?? false,
      decisions: events.filter(({ action }) => action !== "save" && action !== "submit")
        .map((event) => ({ action: event.action, actorName: event.actorName, at: event.occurredAt.toISOString(), reason: event.reason })),
    };
  });

  routes.post("/api/vehicle-permits/:id/actions", {
    schema: { operationId: "actOnVehicleEntry", params, body: Type.Object({
      operationId: uuidSchema, version: Type.Integer({ minimum: 0 }), action,
      draft: Type.Optional(draft), arrival: Type.Optional(arrival), reason: Type.Optional(notes),
    }, { additionalProperties: false }), response: { 200: Type.Object({ id: uuidSchema, version: Type.Integer(), status }), ...failure } },
  }, (request) => db.transaction(async (tx) => {
    available();
    await lockInstallation(tx);
    const access = await authorize(tx, request);
    const { id } = request.params;
    const { operationId, version, action, draft, arrival, reason = "" } = request.body;
    const actor = access.member.id;
    const grants = await activePermitGrants(tx, access, actor);
    const row = await findVehicle(tx, access.company.id, id);
    if (row && !canRead(row, access, grants)) throw unavailable();
    const digest = createHash("sha256").update(JSON.stringify(request.body)).digest("hex");
    const [receipt] = await tx.select().from(vehicleEvents).where(eq(vehicleEvents.operationId, operationId));
    if (receipt) {
      if (!row || receipt.vehicleId !== id || receipt.actorId !== actor || receipt.digest !== digest)
        throw invalid("This operation ID is already in use");
      return { id, version: row.version, status: row.status };
    }
    if ((row?.version ?? 0) !== version) throw invalid("The vehicle permit changed. Reload it and try again");
    let next: Partial<typeof vehiclePermits.$inferInsert>;
    if (action === "save" || action === "submit") {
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
      if (!eligible || (action !== eligible && !(action === "reject" && eligible !== "admit")))
        throw new Problem(403, "VEHICLE_ACTION_FORBIDDEN", "This action requires the current vehicle assignment and permission");
      if (action === "reject") {
        if (!reason.trim()) throw invalid("Record why the vehicle permit cannot proceed");
        await tx.update(vehicleWorkLinks).set({ releasedAt: access.now }).where(eq(vehicleWorkLinks.vehicleId, id));
        next = { status: "rejected" };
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
      ? await tx.update(vehiclePermits).set({ ...next, version: nextVersion, updatedAt: access.now })
        .where(eq(vehiclePermits.id, id)).returning()
      : await tx.insert(vehiclePermits).values({ id, requesterId: actor, version: nextVersion, updatedAt: access.now,
        plantId: next.plantId!, content: next.content!, status: next.status!, snapshot: next.snapshot,
        securityId: next.securityId, safetyId: next.safetyId }).returning();
    if (!written) throw unavailable();
    if (action === "submit")
      await tx.insert(vehicleWorkLinks).values(written.content.workIds.map((workId) => ({ vehicleId: id, workId })));
    await tx.insert(vehicleEvents).values({ operationId, vehicleId: id, actorId: actor,
      actorName: access.member.name, action, version: nextVersion, occurredAt: access.now, digest, reason: reason.trim() });
    await tx.insert(audit).values({ event: "vehicle_permit." + action, actor: access.member.authUserId ?? actor,
      target: id, occurredAt: access.now, detail: { version: String(nextVersion), status: written.status } });
    return { id, version: nextVersion, status: written.status };
  }));
}
