import { bigint, boolean, check, integer, jsonb, pgTable, primaryKey, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { session, user } from "./auth-schema.js";

export * from "./auth-schema.js";

const instant = (name: string) => timestamp(name, { withTimezone: true });

export const companies = pgTable("companies", {
  id: uuid().primaryKey(),
  displayName: text("display_name").notNull(),
});

export const installations = pgTable("installations", {
  singleton: boolean().primaryKey().default(true),
  id: uuid().unique().notNull(),
  companyId: uuid("company_id").unique().notNull().references(() => companies.id),
}, (row) => [check("one_installation", sql`${row.singleton} = true`)]);

export const administrators = pgTable("administrators", {
  companyId: uuid("company_id").notNull().references(() => companies.id),
  userId: text("user_id").notNull().references(() => user.id),
}, (row) => [primaryKey({ columns: [row.companyId, row.userId] })]);

export const assurance = pgTable("mfa_assurance", {
  sessionId: text("session_id").primaryKey().references(() => session.id, { onDelete: "cascade" }),
  verifiedAt: instant("verified_at").defaultNow().notNull(),
});

export const licenses = pgTable("licenses", {
  sequence: integer().primaryKey(),
  licenseId: uuid("license_id").unique().notNull(),
  installationId: uuid("installation_id").notNull().references(() => installations.id),
  signed: text().notNull(),
  startsAt: instant("starts_at").notNull(),
  endsAt: instant("ends_at").notNull(),
  importedAt: instant("imported_at").defaultNow().notNull(),
}, (row) => [
  check("license_sequence", sql`${row.sequence} > 0`),
  check("license_term", sql`${row.endsAt} > ${row.startsAt}`),
]);

export const audit = pgTable("audit_events", {
  id: bigint({ mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
  event: text().notNull(),
  actor: text().notNull(),
  target: text().notNull(),
  detail: jsonb().$type<Record<string, string>>().notNull(),
  occurredAt: instant("occurred_at").defaultNow().notNull(),
});

export const receipts = pgTable("operation_receipts", {
  installationId: uuid("installation_id").notNull().references(() => installations.id),
  actorId: text("actor_id").notNull().references(() => user.id),
  operationId: uuid("operation_id").notNull(),
  digest: text().notNull(),
  result: jsonb().$type<{ displayName: string }>().notNull(),
}, (row) => [primaryKey({ columns: [row.installationId, row.actorId, row.operationId] })]);
