import { and, eq, inArray, isNull } from "drizzle-orm";
import type { FastifyInstance, FastifyRequest } from "fastify";
import type { TypeBoxTypeProvider } from "@fastify/type-provider-typebox";
import { Type, type Static } from "typebox";
import { lockInstallation, type Database, type Reader, type Transaction } from "./db/database.js";
import { audit, companies, companyUsers, organizationUnits, permitAreaMemberships, permitAreas } from "./db/schema.js";
import type { Actor } from "./identity.js";
import { uuidSchema } from "./license.js";
import { Problem, problemResponse } from "./problems.js";

const choice = Type.Object({ id: uuidSchema, name: Type.String() });
const areaSchema = Type.Object({
  ...choice.properties,
  revision: Type.Integer({ minimum: 1 }),
  ownerId: Type.Union([uuidSchema, Type.Null()]),
  secondApproverId: Type.Union([uuidSchema, Type.Null()]),
});
const plantSchema = Type.Object({
  areas: Type.Array(areaSchema),
  units: Type.Array(Type.Object({ ...choice.properties, parentId: uuidSchema, areaId: uuidSchema })),
  users: Type.Array(Type.Object({ ...choice.properties, email: Type.String() })),
});
const areaFields = {
  name: Type.String({ minLength: 1, maxLength: 100 }),
  ownerId: uuidSchema,
  secondApproverId: areaSchema.properties.secondApproverId,
};
const createSchema = Type.Object({
  ...areaFields, id: uuidSchema,
  unitIds: Type.Array(uuidSchema, { minItems: 1, maxItems: 50000, uniqueItems: true }),
});
const editSchema = Type.Object({
  ...areaFields, revision: areaSchema.properties.revision,
  unitIds: Type.Array(uuidSchema, { maxItems: 50000, uniqueItems: true }),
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

export async function readPlant(db: Reader, company: Company, plantId: string) {
  const units = await db.select().from(organizationUnits)
    .where(eq(organizationUnits.companyId, company.id)).orderBy(organizationUnits.name);
  const plant = units.find(unit => unit.id === plantId && unit.levelId === company.hierarchyLevels?.plantId);
  if (!plant)
    throw new Problem(404, "PLANT_NOT_FOUND", "Choose a saved plant");
  const byId = new Map(units.map((unit) => [unit.id, unit]));
  const plantPath = [plant.name];
  let parent = plant.parentId ? byId.get(plant.parentId) : undefined;
  while (parent) {
    plantPath.unshift(parent.name);
    parent = parent.parentId ? byId.get(parent.parentId) : undefined;
  }
  if (plantPath[0] !== company.displayName) plantPath.unshift(company.displayName);
  const areas = await db.select().from(permitAreas).where(eq(permitAreas.plantId, plantId)).orderBy(permitAreas.name);
  if (!areas.some(area => area.id === plantId))
    throw new Problem(503, "DEFAULT_AREA_MISSING", "The plant's Default Area could not be loaded");
  const scoped = descendants(plantId, units);
  const named = await db.select({ unitId: permitAreaMemberships.unitId, areaId: permitAreaMemberships.areaId })
    .from(permitAreaMemberships).innerJoin(permitAreas, eq(permitAreaMemberships.areaId, permitAreas.id))
    .where(eq(permitAreas.plantId, plantId));
  const membership = new Map(named.map(row => [row.unitId, row.areaId]));
  return {
    plantPath,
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

type PlantState = Awaited<ReturnType<typeof readPlant>>;
type AreaMetadata = Pick<Static<typeof createSchema>, "name" | "ownerId" | "secondApproverId">;

function verifyAreaMetadata(
  plant: PlantState, users: Awaited<ReturnType<typeof availableUsers>>, id: string, area: AreaMetadata,
) {
  if (plant.areas.some(row => row.id !== id && row.name.toLowerCase() === area.name.toLowerCase()))
    throw new Problem(409, "AREA_NAME_IN_USE", "That area name is already used in this plant");
  if (area.ownerId === area.secondApproverId)
    throw new Problem(400, "APPROVERS_MUST_DIFFER", "Choose a different person as the second approver");
  const userIds = new Set(users.map(user => user.id));
  if (!userIds.has(area.ownerId) || (area.secondApproverId && !userIds.has(area.secondApproverId)))
    throw new Problem(400, "INVALID_AREA_OWNER", "Select available users for the area owner and second approver");
}

function verifyUnits(plant: PlantState, plantId: string, areaId: string, selected: Set<string>) {
  const units = plant.units.filter(unit => selected.has(unit.id));
  if (units.length !== selected.size)
    throw new Problem(400, "WRONG_PLANT_UNIT", "Select units below this plant only");
  if (units.some(unit => unit.areaId !== plantId && unit.areaId !== areaId))
    throw new Problem(409, "AREA_MEMBERSHIP_CHANGED", "Some selected units are already assigned. Review the available units and try again");
}

async function insertMemberships(tx: Transaction, areaId: string, unitIds: string[]) {
  for (let start = 0; start < unitIds.length; start += 1000) {
    await tx.insert(permitAreaMemberships).values(
      unitIds.slice(start, start + 1000).map(unitId => ({ unitId, areaId })),
    );
  }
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
    verifyAreaMetadata(plant, users, id, { name, ownerId, secondApproverId });
    verifyUnits(plant, plantId, id, selected);
    const [areaWithId] = await tx.select({ id: permitAreas.id }).from(permitAreas).where(eq(permitAreas.id, id));
    if (areaWithId)
      throw new Problem(409, "AREA_ID_IN_USE", "A different area already uses this identity");

    const area = { id, name, ownerId, secondApproverId, revision: 1 };
    await tx.insert(permitAreas).values({ ...area, plantId });
    await insertMemberships(tx, id, unitIds);
    await tx.insert(audit).values({
      event: "permit_area.created", actor: actor.id, target: id,
      detail: { plantId, ownerId, secondApproverId: secondApproverId ?? "", movedUnitIds: unitIds.join(",") },
    });
    return { areas: [...plant.areas, area], units: plant.units.map(unit => selected.has(unit.id) ? { ...unit, areaId: id } : unit), users };
  }));

  routes.put("/api/company-settings/areas/:plantId/:areaId", {
    bodyLimit: 2 * 1024 * 1024,
    schema: {
      operationId: "editPermitArea", params: Type.Object({ plantId: uuidSchema, areaId: uuidSchema }),
      body: editSchema, response: { 200: plantSchema, ...failure },
    },
  }, request => database().transaction(async tx => {
    await lockInstallation(tx);
    const { company, actor } = await authorize(tx, request);
    const { plantId, areaId } = request.params;
    const plant = await readPlant(tx, company, plantId);
    if (areaId === plantId)
      throw new Problem(400, "DEFAULT_AREA_FIXED", "Choose a named area to edit the mapping");
    const current = plant.areas.find(area => area.id === areaId);
    if (!current) throw new Problem(404, "AREA_NOT_FOUND", "Choose a saved area in this plant");

    const { ownerId, secondApproverId, unitIds, revision } = request.body;
    const name = request.body.name.trim();
    if (!name) throw new Problem(400, "AREA_NAME_REQUIRED", "Enter an area name");
    const existing = new Set(plant.units.filter(unit => unit.areaId === areaId).map(unit => unit.id));
    const selected = new Set(unitIds);
    const added = unitIds.filter(id => !existing.has(id));
    const removed = [...existing].filter(id => !selected.has(id));
    const metadataChanged = current.name !== name || current.ownerId !== ownerId ||
      current.secondApproverId !== secondApproverId;
    const changed = metadataChanged || added.length > 0 || removed.length > 0;

    if (current.revision !== revision && (changed || current.revision !== revision + 1))
      throw new Problem(409, "AREA_CHANGED", "This area changed elsewhere. Reopen the saved area before editing");

    const users = await availableUsers(tx, company.id);
    if (!changed) return { ...plant, users };
    const next = { name, ownerId, secondApproverId, revision: revision + 1 };
    verifyAreaMetadata(plant, users, areaId, next);
    verifyUnits(plant, plantId, areaId, selected);

    await tx.update(permitAreas).set(next).where(and(eq(permitAreas.plantId, plantId), eq(permitAreas.id, areaId)));
    // Default Area is implicit. Remove memberships only for units currently in this area.
    for (let start = 0; start < removed.length; start += 1000) {
      await tx.delete(permitAreaMemberships).where(and(
        eq(permitAreaMemberships.areaId, areaId), inArray(permitAreaMemberships.unitId, removed.slice(start, start + 1000)),
      ));
    }
    await insertMemberships(tx, areaId, added);
    await tx.insert(audit).values({
      event: "permit_area.updated", actor: actor.id, target: areaId,
      detail: {
        plantId, revision: String(next.revision),
        previousName: current.name, name,
        previousOwnerId: current.ownerId ?? "", ownerId,
        previousSecondApproverId: current.secondApproverId ?? "", secondApproverId: secondApproverId ?? "",
        addedUnitIds: added.join(","), returnedUnitIds: removed.join(","),
      },
    });
    return { ...await readPlant(tx, company, plantId), users };
  }));

}
