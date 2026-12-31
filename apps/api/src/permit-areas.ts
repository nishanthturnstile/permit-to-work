import { and, eq, isNull } from "drizzle-orm";
import type { FastifyInstance, FastifyRequest } from "fastify";
import type { TypeBoxTypeProvider } from "@fastify/type-provider-typebox";
import { Type } from "typebox";
import { lockInstallation, type Database, type Reader } from "./db/database.js";
import { audit, companies, companyUsers, organizationUnits, permitAreaMemberships, permitAreas } from "./db/schema.js";
import type { Actor } from "./identity.js";
import { uuidSchema } from "./license.js";
import { Problem, problemResponse } from "./problems.js";

const choice = Type.Object({ id: uuidSchema, name: Type.String() });
const areaSchema = Type.Object({
  ...choice.properties,
  ownerId: Type.Union([uuidSchema, Type.Null()]),
  secondApproverId: Type.Union([uuidSchema, Type.Null()]),
});
const plantSchema = Type.Object({
  areas: Type.Array(areaSchema),
  units: Type.Array(Type.Object({ ...choice.properties, parentId: uuidSchema, areaId: uuidSchema })),
  users: Type.Array(Type.Object({ ...choice.properties, email: Type.String() })),
});
const createSchema = Type.Object({
  id: uuidSchema,
  name: Type.String({ minLength: 1, maxLength: 100 }),
  ownerId: uuidSchema,
  secondApproverId: areaSchema.properties.secondApproverId,
  unitIds: Type.Array(uuidSchema, { minItems: 1, maxItems: 50000, uniqueItems: true }),
});
const plantParams = Type.Object({ plantId: uuidSchema });
const failure = {
  400: problemResponse, 401: problemResponse, 403: problemResponse, 404: problemResponse,
  409: problemResponse, 413: problemResponse, 415: problemResponse, 429: problemResponse,
  500: problemResponse, 503: problemResponse,
};
const defaultName = "Default Area";

type Company = typeof companies.$inferSelect;
type Unit = typeof organizationUnits.$inferSelect;
type Access = (db: Reader, request: FastifyRequest) => Promise<{ company: Company; actor: Actor }>;

export async function insertPlantDefault(db: Reader, plantId: string) {
  await db.insert(permitAreas).values({ id: plantId, plantId, name: defaultName });
}

function descendants(plantId: string, units: Unit[]) {
  const children = new Map<string, Unit[]>();
  for (const unit of units) {
    if (!unit.parentId) continue;
    const siblings = children.get(unit.parentId) ?? [];
    siblings.push(unit);
    children.set(unit.parentId, siblings);
  }
  const scoped: Unit[] = [];
  function visit(id: string) {
    for (const unit of children.get(id) ?? []) {
      scoped.push(unit);
      visit(unit.id);
    }
  }
  visit(plantId);
  return scoped;
}

async function readPlant(db: Reader, company: Company, plantId: string) {
  const units = await db.select().from(organizationUnits)
    .where(eq(organizationUnits.companyId, company.id)).orderBy(organizationUnits.name);
  if (!units.some(unit => unit.id === plantId && unit.levelId === company.hierarchyLevels?.plantId))
    throw new Problem(404, "PLANT_NOT_FOUND", "Choose a saved plant");
  const areas = await db.select().from(permitAreas).where(eq(permitAreas.plantId, plantId)).orderBy(permitAreas.name);
  if (!areas.some(area => area.id === plantId))
    throw new Problem(503, "DEFAULT_AREA_MISSING", "The plant's Default Area could not be loaded");
  const scoped = descendants(plantId, units);
  const named = await db.select({ unitId: permitAreaMemberships.unitId, areaId: permitAreaMemberships.areaId })
    .from(permitAreaMemberships).innerJoin(permitAreas, eq(permitAreaMemberships.areaId, permitAreas.id))
    .where(eq(permitAreas.plantId, plantId));
  const membership = new Map(named.map(row => [row.unitId, row.areaId]));
  return {
    areas: areas.sort((a, b) => Number(b.id === plantId) - Number(a.id === plantId)),
    units: scoped.map(unit => ({
      id: unit.id, name: unit.name, parentId: unit.parentId!, areaId: membership.get(unit.id) ?? plantId,
    })),
  };
}

function availableUsers(db: Reader, companyId: string) {
  return db.select({ id: companyUsers.id, name: companyUsers.name, email: companyUsers.email }).from(companyUsers)
    .where(and(eq(companyUsers.companyId, companyId), isNull(companyUsers.disabledAt)))
    .orderBy(companyUsers.name, companyUsers.email);
}

export function registerPermitAreas(app: FastifyInstance, db: Database | undefined, authorize: Access) {
  function database() {
    if (!db) throw new Error("No setup runtime configured");
    return db;
  }
  const routes = app.withTypeProvider<TypeBoxTypeProvider>();
  routes.get("/api/company-settings/areas", {
    schema: { operationId: "readAreaPlants", response: { 200: Type.Object({ plants: Type.Array(choice) }), ...failure } },
  }, async request => {
    const reader = database();
    const { company } = await authorize(reader, request);
    const units = await reader.select().from(organizationUnits)
      .where(eq(organizationUnits.companyId, company.id)).orderBy(organizationUnits.name);
    const byId = new Map(units.map(unit => [unit.id, unit]));
    return { plants: units.filter(unit => unit.levelId === company.hierarchyLevels?.plantId).map(unit => {
      const path = [unit.name];
      for (let parent = byId.get(unit.parentId ?? ""); parent; parent = byId.get(parent.parentId ?? ""))
        path.unshift(parent.name);
      return { id: unit.id, name: path.join(" / ") };
    }) };
  });

  routes.get("/api/company-settings/areas/:plantId", {
    schema: { operationId: "readPlantAreas", params: plantParams, response: { 200: plantSchema, ...failure } },
  }, request => database().transaction(async tx => {
    await lockInstallation(tx);
    const { company } = await authorize(tx, request);
    const plant = await readPlant(tx, company, request.params.plantId);
    return { ...plant, users: await availableUsers(tx, company.id) };
  }));

  routes.post("/api/company-settings/areas/:plantId", {
    bodyLimit: 2 * 1024 * 1024,
    schema: { operationId: "createPermitArea", params: plantParams, body: createSchema, response: { 200: plantSchema, ...failure } },
  }, request => database().transaction(async tx => {
    await lockInstallation(tx);
    const { company, actor } = await authorize(tx, request);
    const { plantId } = request.params;
    const { id, ownerId, secondApproverId, unitIds } = request.body;
    const plant = await readPlant(tx, company, plantId);
    const users = await availableUsers(tx, company.id);
    const name = request.body.name.trim();
    if (!name) throw new Problem(400, "AREA_NAME_REQUIRED", "Enter an area name");
    const selected = new Set(unitIds);
    const existing = plant.areas.find(area => area.id === id);
    if (existing) {
      const members = plant.units.filter(unit => unit.areaId === id);
      if (id !== plantId && existing.name === name && existing.ownerId === ownerId && existing.secondApproverId === secondApproverId &&
          members.length === selected.size && members.every(unit => selected.has(unit.id)))
        return { ...plant, users };
      throw new Problem(409, "AREA_ID_IN_USE", "A different area already uses this identity");
    }
    if (plant.areas.some(area => area.name.toLowerCase() === name.toLowerCase()))
      throw new Problem(409, "AREA_NAME_IN_USE", "That area name is already used in this plant");
    if (ownerId === secondApproverId)
      throw new Problem(400, "APPROVERS_MUST_DIFFER", "Choose a different person as the second approver");
    const userIds = new Set(users.map(user => user.id));
    if (!userIds.has(ownerId) || (secondApproverId && !userIds.has(secondApproverId)))
      throw new Problem(400, "INVALID_AREA_OWNER", "Select available users for the area owner and second approver");
    const withinPlant = plant.units.filter(unit => selected.has(unit.id));
    if (withinPlant.length !== selected.size)
      throw new Problem(400, "WRONG_PLANT_UNIT", "Select units below this plant only");
    if (withinPlant.some(unit => unit.areaId !== plantId))
      throw new Problem(409, "AREA_MEMBERSHIP_CHANGED", "Some selected units are already assigned. Review the available units and try again");
    const [areaWithId] = await tx.select({ id: permitAreas.id }).from(permitAreas).where(eq(permitAreas.id, id));
    if (areaWithId)
      throw new Problem(409, "AREA_ID_IN_USE", "A different area already uses this identity");

    const area = { id, name, ownerId, secondApproverId };
    await tx.insert(permitAreas).values({ ...area, plantId });
    // A unit can only have one explicit membership. Units without an entry are in their plant's Default Area.
    for (let start = 0; start < unitIds.length; start += 1000) {
      await tx.insert(permitAreaMemberships).values(unitIds.slice(start, start + 1000).map(unitId => ({ unitId, areaId: id })));
    }
    await tx.insert(audit).values({
      event: "permit_area.created", actor: actor.id, target: id,
      detail: { plantId, ownerId, secondApproverId: secondApproverId ?? "", movedUnitIds: unitIds.join(",") },
    });
    return { areas: [...plant.areas, area], units: plant.units.map(unit => selected.has(unit.id) ? { ...unit, areaId: id } : unit), users };
  }));
}
