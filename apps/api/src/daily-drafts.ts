import { and, desc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import type { FastifyInstance, FastifyRequest } from "fastify";
import type { TypeBoxTypeProvider } from "@fastify/type-provider-typebox";
import { Type, type Static } from "typebox";
import { loadPhoto, storePhoto, storedPrefix } from "./daily-evidence.js";
import { draftCheckpointSchema, requireDraftCheckpoint } from "./offline-device.js";
import { createHash, randomUUID } from "node:crypto";
import { contractorReferenceMatch } from "./contractors.js";
import { content, type DraftContent } from "./daily-draft-content.js";
import {
  approvalProfileEnabled, latestSubmission,
  validateSubmission, recordSubmission,
} from "./daily-approvals.js";
import {
  dailySafetyCatalog,
  safetyCatalog,
  upgradeSampleSafety,
  validateDraftSafety,
} from "./daily-safety.js";
import { lockInstallation, type Database, type Reader } from "./db/database.js";
import {
  companies,
  audit,
  companyUsers,
  contractors,
  dailyDrafts,
  dailyDraftReceipts,
  dailyPermitRevisions,
  organizationUnits,
} from "./db/schema.js";
import { uuidSchema } from "./license.js";
import { activePermitGrants, editableSubmissionStatuses, requesterCanRead, type PermitAccess, type AuthorizePermitAccess } from "./daily-permit-access.js";
import { readPlant } from "./permit-areas.js";
import { Problem, problemResponse } from "./problems.js";

const draft = Type.Object(
  {
    id: uuidSchema,
    revision: Type.Integer({ minimum: 0 }),
    areaId: uuidSchema,
    requesterId: uuidSchema,
    content,
  },
  { additionalProperties: false },
);
const savedDraft = Type.Object({
  ...draft.properties,
  sampleChecksReplaced: Type.Boolean(),
  unitNeedsSelection: Type.Boolean(),
});
const choice = Type.Object({ id: uuidSchema, name: Type.String() });
const area = Type.Object({
  ...choice.properties,
  plant: Type.String(),
  zone: Type.String(),
  owner: Type.String(),
  ownerId: Type.Union([uuidSchema, Type.Null()]),
  ownerCovered: Type.Boolean(),
  safety: Type.String(),
  safetyId: Type.Union([uuidSchema, Type.Null()]),
  units: Type.Array(Type.Object({ ...choice.properties, path: Type.Array(Type.String()) })),
  editable: Type.Boolean(),
  canSubmit: Type.Boolean(),
});
const workspace = Type.Object({
  requester: Type.String(),
  requesterId: uuidSchema,
  now: Type.String(),
  employees: Type.Array(
    Type.Object({ ...choice.properties, email: Type.String(), unit: Type.String() }),
  ),
  contractors: Type.Array(choice),
  areas: Type.Array(area),
  safetyCatalog,
  submissionEnabled: Type.Boolean(),
  unavailableDrafts: Type.Integer(),
  drafts: Type.Array(
    Type.Object({
      id: uuidSchema,
      areaId: uuidSchema,
      description: Type.String(),
      updated: Type.String(),
      returned: Type.Boolean(),
    }),
  ),
});
const failure = {
  400: problemResponse,
  401: problemResponse,
  403: problemResponse,
  404: problemResponse,
  409: problemResponse,
  413: problemResponse,
  503: problemResponse,
};
async function availableAreas(db: Reader, access: PermitAccess, existingGrants?: Awaited<ReturnType<typeof activePermitGrants>>) {
  const { company, member } = access;
  const grants = existingGrants ?? await activePermitGrants(db, access);
  const names = await db
    .select({ id: companyUsers.id, name: companyUsers.name })
    .from(companyUsers)
    .where(eq(companyUsers.companyId, company.id));
  const plants = await db.query.organizationUnits.findMany({
    where: (unit, { and, eq, isNotNull }) =>
      and(eq(unit.companyId, company.id), isNotNull(unit.timeZone)),
  });
  const areas: Static<typeof area>[] = [];
  for (const plant of plants) {
    if (!plant.timeZone || plant.levelId !== company.hierarchyLevels?.plantId) continue;
    const { areas: mapped, units, plantPath } = await readPlant(db, company, plant.id);
    const byId = new Map(units.map((unit) => [unit.id, unit]));
    for (const row of mapped) {
      const active = grants.filter(({ assignment }) => assignment.areaId === row.id);
      const mine = active
        .filter((g) => g.employee.id === member.id)
        .flatMap((g) => g.role.permissions);
      if (!mine.includes("permit.create")) continue;
      const reviewers = active.filter(
        (g) => g.employee.id !== member.id && g.role.permissions.includes("permit.approve"),
      );
      const owner = reviewers.find((g) => g.employee.id === row.ownerId);
      const safetyCandidates = new Map(
        reviewers
          .filter(
            (g) =>
              g.employee.id !== row.ownerId &&
              active.some(
                (grant) =>
                  grant.employee.id === g.employee.id &&
                  grant.role.permissions.includes("permit.safety_approve"),
              ),
          )
          .map(({ employee }) => [employee.id, employee]),
      );
      const safety = row.secondApproverId
        ? safetyCandidates.get(row.secondApproverId)
        : safetyCandidates.size === 1
          ? safetyCandidates.values().next().value
          : undefined;
      areas.push({
        id: row.id,
        name: row.name,
        plant: plant.name,
        zone: plant.timeZone,
        editable: mine.includes("permit.edit_draft"),
        canSubmit: mine.includes("permit.submit"),
        owner: names.find((person) => person.id === row.ownerId)?.name ?? "",
        ownerId: row.ownerId,
        ownerCovered: !!owner,
        safety: safety?.name ?? "",
        safetyId: safety?.id ?? null,
        units: units
          .filter((u) => u.areaId === row.id)
          .map((unit) => {
            const path = [unit.name];
            let parent = byId.get(unit.parentId);
            while (parent) {
              path.unshift(parent.name);
              parent = byId.get(parent.parentId);
            }
            return { id: unit.id, name: path.join(" / "), path: [...plantPath, ...path] };
          }),
      });
    }
  }
  return areas;
}

function siteOf(areaId: string, content: DraftContent) {
  return { areaId, unitId: content.unitId, spot: content.spot.trim() };
}

function sameSite(a: NonNullable<DraftContent["evidenceSite"]>, b: NonNullable<DraftContent["evidenceSite"]> | undefined) {
  return !!b && a.areaId === b.areaId && a.unitId === b.unitId && a.spot === b.spot;
}

function hasEvidence(content: DraftContent) {
  return !!content.photo || !!content.photos?.length || content.answers.length > 0 || content.workingHeightM !== undefined;
}

function confirmsPpe(content: DraftContent) {
  return content.answers.some((answer) => answer.id === "gen_ppe_issued" && answer.value === "Yes");
}

function validPpeConfirmation(content: DraftContent) {
  const confirmation = content.ppeConfirmation;
  if (!confirmation) return false;
  const ids = new Set([
    ...dailySafetyCatalog.base.ppe,
    ...dailySafetyCatalog.activities
      .filter((activity) => content.activities.includes(activity.id))
      .flatMap((activity) => activity.ppe),
    ...(content.optionalPpe ?? []),
  ]);
  const crew = content.workers.map((worker) => worker.name.trim()).filter(Boolean);
  return (
    confirmation.other === (content.otherPpe ?? "").trim() &&
    confirmation.ids.length === ids.size &&
    new Set(confirmation.ids).size === ids.size &&
    confirmation.ids.every((id) => ids.has(id)) &&
    confirmation.crew.length === crew.length &&
    confirmation.crew.every((name, index) => name === crew[index])
  );
}

export function registerDailyDrafts(
  app: FastifyInstance,
  database: Database | undefined,
  authorize: AuthorizePermitAccess,
) {
  const routes = app.withTypeProvider<TypeBoxTypeProvider>();
  const db = database!;
  const denied = () =>
    new Problem(403, "AREA_REQUIRED", "Check your current area assignment and draft permissions");
  routes.get(
    "/api/daily-drafts",
    { schema: { operationId: "listDailyDrafts", response: { 200: workspace, ...failure } } },
    async (request) => {
      const access = await authorize(db, request);
      const grants = await activePermitGrants(db, access);
      const areas = await availableAreas(db, access, grants);
      const { company, member, now } = access;
      const employees = areas.length
        ? await db
            .select({
              id: companyUsers.id,
              name: companyUsers.name,
              email: companyUsers.email,
              unit: organizationUnits.name,
            })
            .from(companyUsers)
            .leftJoin(
              organizationUnits,
              and(
                eq(organizationUnits.id, companyUsers.unitId),
                eq(organizationUnits.companyId, company.id),
              ),
            )
            .where(and(eq(companyUsers.companyId, company.id), isNull(companyUsers.disabledAt)))
            .orderBy(companyUsers.name, companyUsers.email)
        : [];
      const vendors = areas.length
        ? await db
            .select({
              id: contractors.id,
              name: contractors.name,
              ref: contractors.referenceNumber,
            })
            .from(contractors)
            .where(and(eq(contractors.companyId, company.id), eq(contractors.active, true)))
            .orderBy(contractors.name)
        : [];
      const latest = db.select({
        status: dailyPermitRevisions.status,
        submittedArea: dailyPermitRevisions.areaId,
      }).from(dailyPermitRevisions)
        .where(eq(dailyPermitRevisions.permitId, dailyDrafts.id))
        .orderBy(desc(dailyPermitRevisions.revision)).limit(1).as("latest_submission");
      const rows = await db
        .select({
          id: dailyDrafts.id,
          areaId: dailyDrafts.areaId,
          updated: dailyDrafts.updatedAt,
          description: sql<string>`${dailyDrafts.content}->>'description'`,
          submittedArea: latest.submittedArea,
        })
        .from(dailyDrafts)
        .leftJoinLateral(latest, sql`true`)
        .where(and(eq(dailyDrafts.requesterId, member.id), or(isNull(latest.status), inArray(latest.status, editableSubmissionStatuses))))
        .orderBy(desc(dailyDrafts.updatedAt));
      const visible = rows.filter((row) => areas.some((a) => a.id === row.areaId));
      const readableAreas = new Set(grants.filter((grant) => grant.employee.id === member.id && requesterCanRead([grant]))
        .map(({ assignment }) => assignment.areaId));
      // My Requests already contains any returned revision the requester can read.
      const draftList = visible.filter((row) => !row.submittedArea || !readableAreas.has(row.submittedArea));
      return {
        requester: member.name,
        requesterId: member.id,
        now: now.toISOString(),
        areas,
        safetyCatalog: dailySafetyCatalog,
        submissionEnabled: approvalProfileEnabled(),
        employees: employees.map((employee) => ({ ...employee, unit: employee.unit ?? "" })),
        contractors: vendors.map((v) => ({
          id: v.id,
          name:
            v.ref && vendors.some((other) => other.id !== v.id && other.name === v.name)
              ? v.name + " – " + v.ref
              : v.name,
        })),
        unavailableDrafts: rows.length - visible.length,
        drafts: draftList.map(({ submittedArea, ...row }) => ({
          ...row, returned: !!submittedArea, updated: row.updated.toISOString(),
        })),
      };
    },
  );
  routes.post("/api/daily-drafts/contractors", {
    schema: {
      operationId: "createDraftContractor",
      body: Type.Object({ areaId: uuidSchema, name: Type.String({ minLength: 1, maxLength: 160 }),
        vendorCode: Type.Optional(Type.String({ maxLength: 100 })) }, { additionalProperties: false }),
      response: { 200: choice, ...failure },
    },
  }, (request) => db.transaction(async (tx) => {
    await lockInstallation(tx);
    const access = await authorize(tx, request);
    const { company, member } = access;
    const { areaId } = request.body;
    const grants = await activePermitGrants(tx, access, member.id);
    if (!grants.some(({ assignment, role }) => assignment.areaId === areaId && role.permissions.includes("permit.create")))
      throw denied();
    const name = request.body.name.trim();
    if (!name) throw new Problem(400, "CONTRACTOR_NAME_REQUIRED", "Enter the contractor name");
    const referenceNumber = request.body.vendorCode?.trim() || null;
    const referenceType = referenceNumber ? "vendor-code" : null;
    const sameName = sql`lower(${contractors.name}) = lower(${name})`;
    const existing = await tx.select().from(contractors).where(and(
      eq(contractors.companyId, company.id),
      referenceNumber ? contractorReferenceMatch(name, referenceType, referenceNumber) : sameName,
    )).limit(2);
    if (existing.length) {
      const [match] = existing;
      if (existing.length !== 1 || !match?.active || match.name.toLowerCase() !== name.toLowerCase())
        throw new Problem(409, "CONTRACTOR_ALREADY_LISTED", "A contractor already uses that name or vendor code. Search the directory to select the correct contractor.");
      return { id: match.id, name: match.referenceNumber ? `${match.name} – ${match.referenceNumber}` : match.name };
    }
    const id = randomUUID();
    await tx.insert(contractors).values({ id, companyId: company.id, name, referenceType, referenceNumber,
      contactName: "", contactEmail: "", contactPhone: "", active: true, revision: 1 });
    await tx.insert(audit).values({ event: "contractor.created", actor: member.authUserId!, target: id,
      detail: { active: "true", revision: "1", areaId, source: "daily-permit" } });
    return { id, name: referenceNumber ? `${name} – ${referenceNumber}` : name };
  }));

  routes.get(
    "/api/daily-drafts/:id",
    {
      schema: {
        operationId: "readDailyDraft",
        params: Type.Object({ id: uuidSchema }),
        response: { 200: savedDraft, ...failure },
      },
    },
    async (request) => {
      const access = await authorize(db, request);
      const [row] = await db
        .select()
        .from(dailyDrafts)
        .where(
          and(eq(dailyDrafts.id, request.params.id), eq(dailyDrafts.requesterId, access.member.id)),
        );
      if (!row) throw denied();
      const area = (await availableAreas(db, access)).find((a) => a.id === row.areaId);
      if (!area) throw denied();
      const submitted = await latestSubmission(db, row.id);
      if (submitted && submitted.status !== "returned" && submitted.status !== "recalled")
        throw new Problem(409, "ALREADY_SUBMITTED", "Open the submitted permit from My Requests");
      const content = upgradeSampleSafety(row.content);
      const unitNeedsSelection =
        !!content.unitId && !area.units.some((unit) => unit.id === content.unitId);
      if (unitNeedsSelection) {
        content.unitId = "";
        content.spot = "";
        content.photo = "";
        content.photos = [];
        content.answers = [];
        delete content.workingHeightM;
        delete content.evidenceSite;
        delete content.ppeConfirmation;
      } else {
        if (confirmsPpe(content) && !validPpeConfirmation(content)) {
          content.answers = content.answers.filter((answer) => answer.id !== "gen_ppe_issued");
          delete content.ppeConfirmation;
        }
        if (hasEvidence(content) && !content.evidenceSite)
          content.evidenceSite = siteOf(row.areaId, content);
      }
      if (content.photo) content.photo = await loadPhoto(row.id, content.photo);
      if (content.photos) content.photos = await Promise.all(content.photos.map((photo) => loadPhoto(row.id, photo)));
      return {
        id: row.id,
        revision: row.revision,
        areaId: row.areaId,
        requesterId: access.member.id,
        content,
        sampleChecksReplaced: row.content.catalog === 1,
        unitNeedsSelection,
      };
    },
  );
  const receipt = Type.Object({ revision: Type.Integer() });
  routes.put("/api/daily-drafts", {
    bodyLimit: 6500000,
    schema: { operationId: "saveDailyDraft", body: Type.Object({
      ...draft.properties, operationId: Type.Optional(uuidSchema), draftCheckpoint: Type.Optional(draftCheckpointSchema),
    }, { additionalProperties: false }), response: { 200: receipt, ...failure } },
  }, (request) => {
    const { operationId, draftCheckpoint, ...incoming } = request.body;
    return persist(request, incoming, undefined, operationId, draftCheckpoint);
  });

  routes.post("/api/daily-permits", {
    bodyLimit: 6500000,
    schema: {
      operationId: "submitDailyPermit",
      body: Type.Object({ submissionId: uuidSchema, draft }, { additionalProperties: false }),
      response: { 200: receipt, ...failure },
    },
  }, (request) => persist(request, request.body.draft, request.body.submissionId));

  function persist(request: FastifyRequest, incoming: Static<typeof draft>, submissionId?: string, operationId?: string,
    checkpoint?: Static<typeof draftCheckpointSchema>) {
    return db.transaction(async (tx) => {
      await lockInstallation(tx);
      const access = await authorize(tx, request);
      if (checkpoint) requireDraftCheckpoint(access, checkpoint);
      const { member, company } = access;
      const { id, areaId, revision, content: received, requesterId } = incoming;
      const adHocEmployeeName = received.adHocEmployeeName?.trim().replace(/\s+/g, " ") || undefined;
      const content = { ...received, adHocEmployeeName };
      if (requesterId !== member.id) throw denied();
      const incomingPhotos = [...(content.photo ? [content.photo] : []), ...(content.photos ?? [])];
      if (incomingPhotos.length > 3) throw new Problem(400, "PHOTO", "Choose up to three worksite photos");
      const photoRefs = incomingPhotos.map((photo) => storedPrefix + createHash("sha256").update(Buffer.from(photo, "base64")).digest("hex"));
      const areas = await availableAreas(tx, access);
      const selected = areas.find((a) => a.id === areaId);
      if (!selected) throw denied();
      const [old] = await tx.select().from(dailyDrafts).where(eq(dailyDrafts.id, id));
      const previousArea = old && areas.find((area) => area.id === old.areaId);
      if (old && (old.requesterId !== member.id || !previousArea)) throw denied();
      const draftDigest = operationId && createHash("sha256").update(JSON.stringify(incoming)).digest("hex");
      if (operationId) {
        const [previous] = await tx.select().from(dailyDraftReceipts).where(and(
          eq(dailyDraftReceipts.actorId, member.id), eq(dailyDraftReceipts.operationId, operationId),
        ));
        if (previous) {
          if (previous.draftId === id && previous.digest === draftDigest) return { revision: previous.revision };
          throw new Problem(409, "OPERATION_CONFLICT", "This operation was used for a different draft save");
        }
      }
      const submissionDigest = submissionId && createHash("sha256").update(JSON.stringify(incoming)).digest("hex");
      if (submissionId) {
        const [previous] = await tx.select().from(dailyPermitRevisions)
          .where(eq(dailyPermitRevisions.submissionId, submissionId));
        if (previous) {
          if (old && previous.permitId === id && previous.submissionDigest === submissionDigest)
            return { revision: previous.revision };
          throw new Problem(409, "STALE_SUBMISSION", "This submission no longer matches the current request");
        }
      }
      const submitted = old && await latestSubmission(tx, id);
      if (submitted && submitted.status !== "returned" && submitted.status !== "recalled")
        throw new Problem(409, "ALREADY_SUBMITTED", "Open the submitted permit from My Requests");
      if ((old?.revision ?? 0) !== revision) {
        if (
          !submissionId && !operationId &&
          old?.revision === revision + 1 &&
          old.areaId === areaId &&
          (
            await tx
              .select({ id: dailyDrafts.id })
              .from(dailyDrafts)
              .where(and(eq(dailyDrafts.id, id), eq(dailyDrafts.content, { ...content, photo: "", photos: photoRefs })))
          ).length
        )
          return { revision: old.revision };
        throw new Problem(409, "STALE_DRAFT", "This draft changed. Reopen it from My Requests.");
      }
      if (old && (!previousArea?.editable || !selected.editable)) throw denied();
      validateDraftSafety(content);
      if (content.unitId && !selected.units.some((u) => u.id === content.unitId))
        throw new Problem(400, "UNIT", "Choose a unit in this area");
      if (
        old?.content.unitId &&
        !previousArea?.units.some((unit) => unit.id === old.content.unitId) &&
        !content.unitId
      )
        throw new Problem(400, "UNIT", "The saved unit has moved. Choose the current work unit");
      const site = siteOf(areaId, content);
      if (hasEvidence(content) && !sameSite(site, content.evidenceSite))
        throw new Problem(
          400,
          "EVIDENCE_SITE",
          "Confirm the safety checks and capture the photo for the current worksite",
        );
      if (
        old &&
        incomingPhotos.length > 0 &&
        (old.content.photo && incomingPhotos.includes(old.content.photo) || old.content.photos?.some((photo) => photoRefs.includes(photo))) &&
        !sameSite(site, siteOf(old.areaId, old.content))
      )
        throw new Problem(400, "PHOTO_SITE", "Retake the worksite photo at the new location");
      if (confirmsPpe(content) && !validPpeConfirmation(content))
        throw new Problem(
          400,
          "PPE_CONFIRMATION",
          "Confirm the PPE check for the current equipment and crew",
        );
      const unit = selected.units.find((item) => item.id === content.unitId);
      if (adHocEmployeeName) {
        const [listed] = await tx.select({ id: companyUsers.id }).from(companyUsers).where(and(
          eq(companyUsers.companyId, company.id), isNull(companyUsers.disabledAt),
          sql`lower(regexp_replace(btrim(${companyUsers.name}), '[[:space:]]+', ' ', 'g')) = lower(${adHocEmployeeName})`,
        )).limit(1);
        if (content.employeeId || listed)
          throw new Problem(400, "EMPLOYEE", "Select the employee from the directory if they are already listed");
      }
      const employee = content.employeeId ? await tx.query.companyUsers.findFirst({
        columns: { name: true },
        where: and(eq(companyUsers.id, content.employeeId), eq(companyUsers.companyId, company.id), isNull(companyUsers.disabledAt)),
      }) : undefined;
      if (content.employeeId && !employee) throw new Problem(400, "EMPLOYEE", "Choose an active employee");
      const contractor = content.contractorId ? await tx.query.contractors.findFirst({
        columns: { name: true },
        where: and(eq(contractors.id, content.contractorId), eq(contractors.companyId, company.id), eq(contractors.active, true)),
      }) : undefined;
      if (content.contractorId && !contractor) throw new Problem(400, "CONTRACTOR", "Choose an active contractor");
      if (submissionId) validateSubmission(content, access, selected, incomingPhotos.length);
      const savedByPhoto = new Map(await Promise.all([...new Set(incomingPhotos)].map(async (photo) =>
        [photo, await storePhoto(id, photo)] as const
      )));
      const savedPhotos = incomingPhotos.map((photo) => savedByPhoto.get(photo)!);
      const submitAccess = submissionId ? await authorize(tx, request) : access;
      const submitArea = submissionId
        ? (await availableAreas(tx, submitAccess)).find((area) => area.id === areaId)
        : selected;
      if (!submitArea) throw denied();
      const routing = submissionId && validateSubmission(content, submitAccess, submitArea, incomingPhotos.length);
      const savedContent = { ...content, photo: "", photos: savedPhotos };
      const values = {
        id,
        areaId,
        requesterId: member.id,
        content: savedContent,
        revision: revision + 1,
        updatedAt: submitAccess.now,
      };
      if (old) await tx.update(dailyDrafts).set(values).where(eq(dailyDrafts.id, id));
      else await tx.insert(dailyDrafts).values(values);
      if (operationId && draftDigest) await tx.insert(dailyDraftReceipts).values({
        actorId: member.id, operationId, draftId: id, revision: values.revision, digest: draftDigest,
      });
      if (submissionId && submissionDigest && routing) {
        await recordSubmission(tx, submitAccess, {
          ...routing, permitId: id, areaId, submissionId, submissionDigest, revision: values.revision,
        }, {
          content: savedContent,
          requesterName: member.name,
          employeeName: employee?.name ?? adHocEmployeeName!,
          contractorName: contractor?.name ?? "",
          unitName: unit!.name,
          plantName: selected.plant,
          areaName: selected.name,
          zone: selected.zone,
          ownerName: submitArea.owner,
          safetyName: submitArea.safety,
        });
      }
      return { revision: values.revision };
    });
  }
}
