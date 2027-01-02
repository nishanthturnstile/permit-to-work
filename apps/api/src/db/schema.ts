import { type AnyPgColumn, bigint, boolean, check, date, foreignKey, index, integer, jsonb, pgTable, primaryKey, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { session, user } from "./auth-schema.js";

export * from "./auth-schema.js";

const instant = (name: string) => timestamp(name, { withTimezone: true });

export const companies = pgTable("companies", {
  id: uuid().primaryKey(),
  displayName: text("display_name").notNull(),
  legalName: text("legal_name"),
  parentCompany: text("parent_company"),
  businessAddress: text("business_address"),
  mainContact: text("main_contact"),
  detailsSavedAt: instant("details_saved_at"),
  hierarchyLevels: jsonb("hierarchy_levels").$type<{
    revision: number;
    levels: { id: string; name: string }[];
    plantId: string;
  }>(),
});

export const installations = pgTable("installations", {
  singleton: boolean().primaryKey().default(true),
  id: uuid().unique().notNull(),
  companyId: uuid("company_id").unique().notNull().references(() => companies.id),
  permitPause: text("permit_pause"),
  permitEpoch: uuid("permit_epoch").notNull().defaultRandom(),
}, (row) => [check("one_installation", sql`${row.singleton} = true`)]);

export const authenticationPolicy = pgTable("authentication_policy", {
  singleton: boolean().primaryKey().default(true),
  mfaRequired: boolean("mfa_required").notNull(),
}, (row) => [check("one_authentication_policy", sql`${row.singleton} = true`)]);

export const administrators = pgTable("administrators", {
  companyId: uuid("company_id").notNull().references(() => companies.id),
  userId: text("user_id").notNull().references(() => user.id),
  providerSetup: boolean("provider_setup").default(false).notNull(),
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
  result: jsonb().$type<{
    displayName: string;
    onboarding?: { legalName: string; businessAddress: string; mainContact: string; saved: boolean };
  }>().notNull(),
}, (row) => [primaryKey({ columns: [row.installationId, row.actorId, row.operationId] })]);

export const organizationUnits = pgTable("organization_units", {
  id: uuid().primaryKey(),
  companyId: uuid("company_id").notNull().references(() => companies.id),
  parentId: uuid("parent_id").references((): AnyPgColumn => organizationUnits.id),
  levelId: uuid("level_id").notNull(),
  name: text().notNull(),
  timeZone: text("time_zone"),
  revision: integer().notNull(),
  createdAt: instant("created_at").defaultNow().notNull(),
});

export const permitRoles = pgTable("permit_roles", {
  id: uuid().primaryKey(),
  companyId: uuid("company_id").notNull().references(() => companies.id),
  name: text().notNull(),
  permissions: text().array().notNull(),
  revision: integer().notNull(),
});

export const companyUsers = pgTable("company_users", {
  id: uuid().primaryKey(),
  companyId: uuid("company_id").notNull().references(() => companies.id),
  name: text().notNull(),
  email: text().notNull().unique(),
  roleId: uuid("role_id").notNull().references(() => permitRoles.id),
  unitId: uuid("unit_id").notNull().references(() => organizationUnits.id),
  jobTitle: text("job_title").notNull(),
  phone: text().notNull(),
  location: text().notNull(),
  revision: integer().notNull(),
  authUserId: text("auth_user_id").unique().references(() => user.id),
  disabledAt: instant("disabled_at"),
  invitationDigest: text("invitation_digest").unique(),
  invitationExpiresAt: instant("invitation_expires_at"),
});

export const permitAreas = pgTable("permit_areas", {
  id: uuid().primaryKey(),
  plantId: uuid("plant_id").notNull().references(() => organizationUnits.id),
  name: text().notNull(),
  ownerId: uuid("owner_id").references(() => companyUsers.id),
  secondApproverId: uuid("second_approver_id").references(() => companyUsers.id),
  revision: integer().default(1).notNull(),
}, (row) => [
  uniqueIndex("permit_area_name_in_plant").on(row.plantId, sql`lower(${row.name})`),
  check("permit_area_default", sql`
    (${row.id} = ${row.plantId} and ${row.name} = 'Default Area' and ${row.ownerId} is null and ${row.secondApproverId} is null)
    or (${row.id} <> ${row.plantId} and lower(${row.name}) <> 'default area' and ${row.ownerId} is not null)
  `),
  check("permit_area_distinct_approvers", sql`${row.ownerId} is distinct from ${row.secondApproverId} or ${row.secondApproverId} is null`),
]);

export const permitAreaMemberships = pgTable("permit_area_memberships", {
  unitId: uuid("unit_id").primaryKey().references(() => organizationUnits.id),
  areaId: uuid("area_id").notNull().references(() => permitAreas.id),
});

export const permitAreaAssignments = pgTable("permit_area_assignments", {
  id: uuid().primaryKey(),
  areaId: uuid("area_id").notNull().references(() => permitAreas.id),
  employeeId: uuid("employee_id").notNull().references(() => companyUsers.id),
  roleId: uuid("role_id").notNull().references(() => permitRoles.id),
  validFrom: date("valid_from").notNull(),
  validTo: date("valid_to"),
  revokedAt: instant("revoked_at"),
  revocationReason: text("revocation_reason"),
  createdAt: instant("created_at").defaultNow().notNull(),
}, (row) => [
  index("permit_area_assignment_lookup").on(row.areaId, row.employeeId, row.roleId),
  check("permit_area_assignment_dates", sql`${row.validTo} is null or ${row.validFrom} <= ${row.validTo}`),
  check("permit_area_assignment_revocation", sql`(${row.revokedAt} is null) = (${row.revocationReason} is null)`),
]);

export const contractors = pgTable("contractors", {
  id: uuid().primaryKey(),
  companyId: uuid("company_id").notNull().references(() => companies.id),
  name: text().notNull(),
  referenceType: text("reference_type").$type<"vendor-code" | "gstin" | "registration-number" | "other">(),
  referenceNumber: text("reference_number"),
  contactName: text("contact_name").notNull(),
  contactEmail: text("contact_email").notNull(),
  contactPhone: text("contact_phone").notNull(),
  active: boolean().notNull(),
  revision: integer().notNull(),
}, (row) => [
  uniqueIndex("contractor_company_reference").on(row.companyId, row.referenceType, sql`lower(${row.referenceNumber})`)
    .where(sql`${row.referenceNumber} is not null`),
  uniqueIndex("contractor_company_name_without_reference").on(row.companyId, sql`lower(${row.name})`)
    .where(sql`${row.referenceNumber} is null`),
  check("contractor_reference_pair", sql`(${row.referenceType} is null) = (${row.referenceNumber} is null)`),
]);

export const companyHandoffs = pgTable("company_handoffs", {
  companyId: uuid("company_id").primaryKey().references(() => companies.id),
  id: uuid().notNull().unique(),
  providerUserId: text("provider_user_id").notNull().references(() => user.id),
  recipientId: uuid("recipient_id").notNull().references(() => companyUsers.id),
  startedAt: instant("started_at").notNull(),
  clientUserId: text("client_user_id").references(() => user.id),
  acceptedAt: instant("accepted_at"),
}, (row) => [
  check("company_handoff_accepted", sql`(${row.clientUserId} is null) = (${row.acceptedAt} is null)`),
]);

export const dailyDrafts = pgTable("daily_drafts", {
  id: uuid().primaryKey(),
  requesterId: uuid("requester_id").notNull().references(() => companyUsers.id),
  areaId: uuid("area_id").notNull().references(() => permitAreas.id),
  revision: integer().notNull(),
  updatedAt: instant("updated_at").notNull(),
  content: jsonb().$type<import("../daily-draft-content.js").DraftContent>().notNull(),
}, row => [index("daily_drafts_requester").on(row.requesterId, row.updatedAt)]);

export const dailyDraftReceipts = pgTable("daily_draft_receipts", {
  actorId: uuid("actor_id").notNull().references(() => companyUsers.id),
  operationId: uuid("operation_id").notNull(),
  draftId: uuid("draft_id").notNull().references(() => dailyDrafts.id),
  revision: integer().notNull(),
  digest: text().notNull(),
}, (row) => [primaryKey({ columns: [row.actorId, row.operationId] })]);

export const dailyPermitRevisions = pgTable("daily_permit_revisions", {
  permitId: uuid("permit_id").notNull().references(() => dailyDrafts.id),
  revision: integer().notNull(),
  submissionId: uuid("submission_id").notNull().unique(),
  submissionDigest: text("submission_digest").notNull(),
  areaId: uuid("area_id").notNull().references(() => permitAreas.id),
  ownerId: uuid("owner_id").notNull().references(() => companyUsers.id),
  safetyId: uuid("safety_id").notNull().references(() => companyUsers.id),
  status: text().$type<import("../daily-approvals.js").PermitStatus>().notNull(),
  submittedAt: instant("submitted_at").notNull(),
  updatedAt: instant("updated_at").notNull(),
  startsAt: instant("starts_at").notNull(),
  finishesAt: instant("finishes_at").notNull(),
  snapshot: jsonb().$type<import("../daily-approvals.js").PermitSnapshot>().notNull(),
}, (row) => [
  primaryKey({ columns: [row.permitId, row.revision] }),
  index("daily_permit_revisions_area").on(row.areaId, row.updatedAt),
]);

export const dailyPermitDecisions = pgTable("daily_permit_decisions", {
  operationId: uuid("operation_id").primaryKey(),
  permitId: uuid("permit_id").notNull(),
  revision: integer().notNull(),
  stage: text().$type<import("../daily-approvals.js").DecisionStage>().notNull(),
  action: text().$type<import("../daily-approvals.js").DecisionAction>().notNull(),
  actorId: uuid("actor_id").notNull().references(() => companyUsers.id),
  decidedAt: instant("decided_at").notNull(),
  detail: jsonb().$type<import("../daily-approvals.js").DecisionDetail>().notNull(),
});

export const dailyPermitNumbers = pgTable("daily_permit_numbers", {
  permitId: uuid("permit_id").primaryKey().references(() => dailyDrafts.id),
  number: integer().notNull().generatedAlwaysAsIdentity().unique(),
});

export const dailyPermitClosures = pgTable("daily_permit_closures", {
  permitId: uuid("permit_id").primaryKey(),
  revision: integer().notNull(),
  operationId: uuid("operation_id").notNull().unique(),
  actorId: uuid("actor_id").notNull().references(() => companyUsers.id),
  actorName: text("actor_name").notNull(),
  closedAt: instant("closed_at").notNull(),
  photo: text(),
  digest: text().notNull(),
}, (row) => [
  foreignKey({ columns: [row.permitId, row.revision], foreignColumns: [dailyPermitRevisions.permitId, dailyPermitRevisions.revision] }),
]);

export const vehiclePermits = pgTable("vehicle_permits", {
  id: uuid().primaryKey(),
  plantId: uuid("plant_id").notNull().references(() => organizationUnits.id),
  requesterId: uuid("requester_id").notNull().references(() => companyUsers.id),
  number: integer().generatedAlwaysAsIdentity().notNull().unique(),
  version: integer().notNull(),
  status: text().$type<import("../vehicle-entry.js").VehicleStatus>().notNull(),
  restoredHold: boolean("restored_hold").notNull().default(false),
  content: jsonb().$type<import("../vehicle-entry.js").VehicleDraft>().notNull(),
  snapshot: jsonb().$type<import("../vehicle-entry.js").VehicleSnapshot>(),
  securityId: uuid("security_id").references(() => companyUsers.id),
  safetyId: uuid("safety_id").references(() => companyUsers.id),
  updatedAt: instant("updated_at").notNull(),
}, (row) => [index("vehicle_permits_plant").on(row.plantId, row.updatedAt)]);

export const vehiclePermitSubmissions = pgTable("vehicle_permit_submissions", {
  vehicleId: uuid("vehicle_id").notNull().references(() => vehiclePermits.id, { onDelete: "cascade" }),
  version: integer().notNull(),
  plantId: uuid("plant_id").notNull().references(() => organizationUnits.id),
  securityId: uuid("security_id").references(() => companyUsers.id),
  safetyId: uuid("safety_id").references(() => companyUsers.id),
  submittedAt: instant("submitted_at").notNull(),
  status: text().$type<import("../vehicle-entry.js").VehicleStatus>().notNull(),
  content: jsonb().$type<import("../vehicle-entry.js").VehicleDraft>().notNull(),
  snapshot: jsonb().$type<import("../vehicle-entry.js").VehicleSnapshot>().notNull(),
  verification: jsonb().$type<import("../vehicle-entry.js").VehicleDraft["arrival"]>(),
}, (row) => [primaryKey({ columns: [row.vehicleId, row.version] })]);

export const vehicleWorkLinks = pgTable("vehicle_work_links", {
  vehicleId: uuid("vehicle_id").notNull().references(() => vehiclePermits.id),
  workId: uuid("work_id").notNull().references(() => dailyDrafts.id),
  releasedAt: instant("released_at"),
}, (row) => [
  primaryKey({ columns: [row.vehicleId, row.workId] }),
  uniqueIndex("vehicle_work_current").on(row.workId).where(sql`${row.releasedAt} is null`),
]);

export const vehicleEvents = pgTable("vehicle_events", {
  operationId: uuid("operation_id").primaryKey(),
  vehicleId: uuid("vehicle_id").notNull().references(() => vehiclePermits.id),
  actorId: uuid("actor_id").notNull().references(() => companyUsers.id),
  actorName: text("actor_name").notNull(),
  action: text().$type<import("../vehicle-entry.js").VehicleAction>().notNull(),
  version: integer().notNull(),
  occurredAt: instant("occurred_at").notNull(),
  digest: text().notNull(),
  reason: text().notNull(),
  intervention: jsonb().$type<{ roleName: string; grantIds: string[]; photo?: string }>(),
}, (row) => [index("vehicle_events_permit").on(row.vehicleId, row.version)]);

export const dailyNotifications = pgTable("daily_notifications", {
  id: uuid().defaultRandom().primaryKey(),
  employeeId: uuid("employee_id").notNull().references(() => companyUsers.id),
  permitId: uuid("permit_id"),
  vehicleId: uuid("vehicle_id").references(() => vehiclePermits.id, { onDelete: "cascade" }),
  revision: integer().notNull(),
  kind: text().$type<import("../daily-notifications.js").NoticeKind>().notNull(),
  eventId: uuid("event_id").notNull(),
  dueAt: instant("due_at").notNull(),
  seenAt: instant("seen_at"),
  push: boolean().notNull(),
}, (row) => [
  foreignKey({ columns: [row.permitId, row.revision], foreignColumns: [dailyPermitRevisions.permitId, dailyPermitRevisions.revision] }).onDelete("cascade"),
  check("notification_subject", sql`num_nonnulls(${row.permitId}, ${row.vehicleId}) = 1`),
  uniqueIndex("vehicle_notification_event").on(row.employeeId, row.vehicleId, row.eventId)
    .where(sql`${row.vehicleId} is not null and ${row.kind} <> 'vehicle_gate'`),
  uniqueIndex("vehicle_notification_gate").on(row.employeeId, row.vehicleId, row.eventId).where(sql`${row.kind} = 'vehicle_gate'`),
  index("vehicle_notification_subject").on(row.vehicleId, row.revision).where(sql`${row.vehicleId} is not null`),
  uniqueIndex("daily_notifications_event").on(row.employeeId, row.permitId, row.revision, row.kind, row.eventId),
  index("daily_notifications_inbox").on(row.employeeId, row.dueAt.desc()),
  index("daily_notifications_due").on(row.dueAt).where(sql`${row.push}`),
]);

export const pushDevices = pgTable("push_devices", {
  id: uuid().defaultRandom().primaryKey(),
  employeeId: uuid("employee_id").notNull().references(() => companyUsers.id),
  sessionId: text("session_id").notNull().unique().references(() => session.id, { onDelete: "cascade" }),
  endpoint: text().unique().notNull(),
  keys: jsonb().$type<{ auth: string; p256dh: string }>().notNull(),
  enabledAt: instant("enabled_at").notNull(),
  lastTestAt: instant("last_test_at"),
}, (row) => [index("push_devices_employee").on(row.employeeId)]);

export const pushDeliveries = pgTable("push_deliveries", {
  id: uuid().defaultRandom().primaryKey(),
  deviceId: uuid("device_id").notNull().references(() => pushDevices.id, { onDelete: "cascade" }),
  noticeId: uuid("notice_id").references(() => dailyNotifications.id, { onDelete: "cascade" }),
  nextAttempt: instant("next_attempt").notNull(),
  readyAt: instant("ready_at"),
  attempts: integer().default(0).notNull(),
  outcome: text(),
}, (row) => [
  uniqueIndex("push_deliveries_event").on(row.deviceId, row.noticeId),
  index("push_deliveries_pending").on(row.nextAttempt).where(sql`${row.outcome} is null`),
]);
