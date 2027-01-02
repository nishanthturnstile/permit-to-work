import { and, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import type { TypeBoxTypeProvider } from "@fastify/type-provider-typebox";
import { Type } from "typebox";
import { canRead as canReadDaily } from "./daily-approvals.js";
import { activePermitGrants, requesterCanRead, type AuthorizePermitAccess } from "./daily-permit-access.js";
import type { Database } from "./db/database.js";
import { dailyDraftReceipts, dailyDrafts, dailyPermitClosures, dailyPermitDecisions, dailyPermitRevisions, permitAreas, vehicleEvents, vehiclePermits } from "./db/schema.js";
import { uuidSchema } from "./license.js";
import { Problem, problemResponse } from "./problems.js";
import { canRead as canReadVehicle, findVehicle } from "./vehicle-entry.js";

const absent = () => new Problem(404, "OPERATION_NOT_FOUND", "There is no accessible confirmation for this operation.");
const kind = Type.Union([Type.Literal("daily"), Type.Literal("vehicle")]);

export function registerPermitReceipts(app: FastifyInstance, db: Database, authorize: AuthorizePermitAccess) {
  app.withTypeProvider<TypeBoxTypeProvider>().get("/api/permit-operations/:kind/:id/:operationId", {
    schema: {
      operationId: "readPermitOperation",
      params: Type.Object({ kind, id: uuidSchema, operationId: uuidSchema }),
      response: { 200: Type.Object({
        revision: Type.Integer(), action: Type.String(),
      }), 401: problemResponse, 403: problemResponse, 404: problemResponse, 503: problemResponse },
    },
  }, (request) => db.transaction(async (tx) => {
    const access = await authorize(tx, request);
    const actor = access.member.id;
    const { id, operationId } = request.params;
    const grants = await activePermitGrants(tx, access, actor);
    if (request.params.kind === "vehicle") {
      const permit = await findVehicle(tx, access.company.id, id);
      const [event] = await tx.select().from(vehicleEvents).where(and(
        eq(vehicleEvents.vehicleId, id), eq(vehicleEvents.operationId, operationId), eq(vehicleEvents.actorId, actor),
      ));
      if (!event || !permit || !canReadVehicle(permit, access, grants)) throw absent();
      return { revision: event.version, action: event.action };
    }
    const [draft] = await tx.select().from(dailyDrafts).where(eq(dailyDrafts.id, id));
    if (!draft) throw absent();
    const currentGrants = grants.filter(({ assignment }) => assignment.areaId === draft.areaId);
    if (draft.requesterId === actor && requesterCanRead(currentGrants)) {
      const [saved] = await tx.select().from(dailyDraftReceipts).where(and(
        eq(dailyDraftReceipts.draftId, id), eq(dailyDraftReceipts.operationId, operationId), eq(dailyDraftReceipts.actorId, actor),
      ));
      if (saved) return { revision: saved.revision, action: "save" };
      const [submitted] = await tx.select({ revision: dailyPermitRevisions.revision, areaId: dailyPermitRevisions.areaId })
        .from(dailyPermitRevisions).where(and(eq(dailyPermitRevisions.permitId, id), eq(dailyPermitRevisions.submissionId, operationId)));
      if (submitted && requesterCanRead(grants.filter(({ assignment }) => assignment.areaId === submitted.areaId)))
        return { revision: submitted.revision, action: "submit" };
    }
    const [closed] = await tx.select().from(dailyPermitClosures).where(and(
      eq(dailyPermitClosures.permitId, id), eq(dailyPermitClosures.operationId, operationId), eq(dailyPermitClosures.actorId, actor),
    ));
    const [decision] = await tx.select().from(dailyPermitDecisions).where(and(
      eq(dailyPermitDecisions.permitId, id), eq(dailyPermitDecisions.operationId, operationId), eq(dailyPermitDecisions.actorId, actor),
    ));
    const revision = closed?.revision ?? decision?.revision;
    if (revision === undefined) throw absent();
    const [permit] = await tx.select({ row: dailyPermitRevisions, plantId: permitAreas.plantId }).from(dailyPermitRevisions)
      .innerJoin(permitAreas, eq(permitAreas.id, dailyPermitRevisions.areaId))
      .where(and(eq(dailyPermitRevisions.permitId, id), eq(dailyPermitRevisions.revision, revision)));
    const [ownerApproved] = await tx.select({ id: dailyPermitDecisions.operationId }).from(dailyPermitDecisions).where(and(
      eq(dailyPermitDecisions.permitId, id), eq(dailyPermitDecisions.revision, revision),
      eq(dailyPermitDecisions.stage, "area_owner"), eq(dailyPermitDecisions.action, "approve"),
    )).limit(1);
    if (!permit || !canReadDaily(permit.row, draft.requesterId, permit.plantId, access, grants, !!ownerApproved)) throw absent();
    return { revision, action: decision?.action ?? "close" };
  }, { isolationLevel: "repeatable read", accessMode: "read only" }));
}
