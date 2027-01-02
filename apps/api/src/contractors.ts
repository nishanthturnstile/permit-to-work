import { and, eq, isNull, ne, sql } from "drizzle-orm";
import type { FastifyInstance, FastifyRequest } from "fastify";
import type { TypeBoxTypeProvider } from "@fastify/type-provider-typebox";
import { Type } from "typebox";
import { lockInstallation, type Database, type Reader } from "./db/database.js";
import { audit, contractors } from "./db/schema.js";
import type { Actor } from "./identity.js";
import { uuidSchema } from "./license.js";
import { Problem, problemResponse } from "./problems.js";

const lookupFields = {
  id: uuidSchema,
  name: Type.String({ minLength: 1, maxLength: 160 }),
  referenceType: Type.Union([
    Type.Literal("vendor-code"), Type.Literal("gstin"), Type.Literal("registration-number"),
    Type.Literal("other"), Type.Null(),
  ]),
  referenceNumber: Type.Union([Type.String({ minLength: 1, maxLength: 100 }), Type.Null()]),
};
const contractorSchema = Type.Object({
  ...lookupFields,
  contactName: Type.String({ maxLength: 120 }),
  contactEmail: Type.String({ maxLength: 254 }),
  contactPhone: Type.String({ maxLength: 50 }),
  active: Type.Boolean(),
  revision: Type.Integer({ minimum: 0 }),
});
const failure = {
  400: problemResponse, 401: problemResponse, 403: problemResponse, 409: problemResponse,
  413: problemResponse, 415: problemResponse, 429: problemResponse, 500: problemResponse, 503: problemResponse,
};
type Access = (db: Reader, request: FastifyRequest) => Promise<{ company: { id: string }; actor: Actor }>;

export function contractorReferenceMatch(name: string, type: "vendor-code" | "gstin" | "registration-number" | "other" | null, number: string | null) {
  return number && type
    ? and(eq(contractors.referenceType, type), sql`lower(${contractors.referenceNumber}) = lower(${number})`)
    : and(isNull(contractors.referenceNumber), sql`lower(${contractors.name}) = lower(${name})`);
}

export function lookupActiveContractors(db: Reader, companyId: string, query: string) {
  const term = query.trim();
  return db.select({
    id: contractors.id, name: contractors.name,
    referenceType: contractors.referenceType, referenceNumber: contractors.referenceNumber,
  }).from(contractors)
    .where(and(
      eq(contractors.companyId, companyId),
      eq(contractors.active, true),
      term ? sql`strpos(lower(concat_ws(' ', ${contractors.name}, ${contractors.referenceNumber})), lower(${term})) > 0` : undefined,
    ))
    .orderBy(contractors.name, contractors.id)
    .limit(50);
}

export function registerContractors(app: FastifyInstance, db: Database | undefined, authorize: Access) {
  function database() {
    if (!db) throw new Error("No setup runtime configured");
    return db;
  }

  const routes = app.withTypeProvider<TypeBoxTypeProvider>();
  routes.get("/api/company-settings/contractors", {
    schema: { operationId: "readContractors", response: {
      200: Type.Object({ contractors: Type.Array(contractorSchema) }), ...failure,
    } },
  }, async request => {
    const reader = database();
    const { company } = await authorize(reader, request);
    const directory = await reader.select().from(contractors)
      .where(eq(contractors.companyId, company.id)).orderBy(contractors.name, contractors.id);
    return { contractors: directory };
  });

  routes.get("/api/company-settings/contractors/lookup", {
    schema: {
      operationId: "lookupContractors",
      querystring: Type.Object({ q: Type.Optional(Type.String({ maxLength: 160 })) }),
      response: { 200: Type.Object({ options: Type.Array(Type.Object(lookupFields)) }), ...failure },
    },
  }, async request => {
    const reader = database();
    const { company } = await authorize(reader, request);
    return { options: await lookupActiveContractors(reader, company.id, request.query.q ?? "") };
  });

  routes.put("/api/company-settings/contractors", {
    schema: { operationId: "saveContractor", body: contractorSchema, response: { 200: contractorSchema, ...failure } },
  }, request => database().transaction(async tx => {
    await lockInstallation(tx);
    const { company, actor } = await authorize(tx, request);
    const { id, revision, active, referenceType } = request.body;
    const name = request.body.name.trim();
    const referenceNumber = request.body.referenceNumber?.trim() || null;
    const contactEmail = request.body.contactEmail.trim();
    if (!name) throw new Problem(400, "CONTRACTOR_NAME_REQUIRED", "Enter the contractor name");
    if (Boolean(referenceType) !== Boolean(referenceNumber))
      throw new Problem(400, "CONTRACTOR_REFERENCE_INCOMPLETE", "Enter both the reference type and number, or leave both blank");
    if (contactEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contactEmail))
      throw new Problem(400, "INVALID_CONTACT_EMAIL", "Enter a valid contact email address");

    const values = {
      name, referenceType, referenceNumber, contactEmail, active,
      contactName: request.body.contactName.trim(), contactPhone: request.body.contactPhone.trim(),
    };
    const [current] = await tx.select().from(contractors)
      .where(and(eq(contractors.companyId, company.id), eq(contractors.id, id)));
    const same = current && Object.entries(values).every(([field, value]) => current[field as keyof typeof values] === value);
    if (same && (current.revision === revision || current.revision === revision + 1)) return current;
    if ((current?.revision ?? 0) !== revision)
      throw new Problem(409, "CONTRACTOR_CHANGED", "This contractor changed elsewhere. Reopen the saved record.");

    const duplicate = contractorReferenceMatch(name, referenceType, referenceNumber);
    const [conflict] = await tx.select({ id: contractors.id }).from(contractors)
      .where(and(eq(contractors.companyId, company.id), ne(contractors.id, id), duplicate)).limit(1);
    if (conflict) throw new Problem(409, "CONTRACTOR_ALREADY_LISTED", referenceNumber
      ? "This reference is already used by a contractor."
      : "A contractor with this name and no reference is already listed.");

    const record = { ...values, revision: revision + 1 };
    const [saved] = current
      ? await tx.update(contractors).set(record).where(and(eq(contractors.id, id), eq(contractors.companyId, company.id))).returning()
      : await tx.insert(contractors).values({ ...record, id, companyId: company.id }).returning();
    await tx.insert(audit).values({
      event: current ? "contractor.updated" : "contractor.created", actor: actor.id, target: id,
      detail: { active: String(active), revision: String(record.revision) },
    });
    return saved!;
  }));
}
