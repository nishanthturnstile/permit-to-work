import { and, eq, exists, isNull, notExists, sql, type SQLWrapper } from "drizzle-orm";
import type { Reader } from "./db/database.js";
import { vehicleEvents, vehiclePermits, vehicleWorkLinks } from "./db/schema.js";

export function matchesLinkedRevision(workId: string | SQLWrapper, revision: number | SQLWrapper) {
  return sql`${vehiclePermits.snapshot}->'works' @> jsonb_build_array(
    jsonb_build_object('id', ${workId}::uuid, 'revision', ${revision}::integer)
  )`;
}

export function wasVehicleInterrupted(db: Reader) {
  const event = db.select({ operationId: vehicleEvents.operationId }).from(vehicleEvents)
    .where(and(eq(vehicleEvents.vehicleId, vehiclePermits.id), eq(vehicleEvents.action, "hold")));
  return sql<boolean>`(${vehiclePermits.restoredHold} or ${exists(event)})`;
}

export function gateDispositionPending(db: Reader) {
  const event = (action: "admit" | "disposition") => db.select({ id: vehicleEvents.operationId }).from(vehicleEvents)
    .where(and(eq(vehicleEvents.vehicleId, vehiclePermits.id), eq(vehicleEvents.action, action)));
  return sql<boolean>`(${exists(event("admit"))} and ${wasVehicleInterrupted(db)} and ${notExists(event("disposition"))})`;
}

export function vehicleWorkIsBlocked(db: Reader, workId: string | SQLWrapper, revision: number | SQLWrapper) {
  const links = db.select({ id: vehiclePermits.id }).from(vehicleWorkLinks)
    .innerJoin(vehiclePermits, eq(vehiclePermits.id, vehicleWorkLinks.vehicleId));
  const workLink = and(sql`${vehicleWorkLinks.workId} = ${workId}`, matchesLinkedRevision(workId, revision));
  const interrupted = exists(links.where(and(workLink, wasVehicleInterrupted(db))));
  const noAdmittedVehicle = notExists(db.select({ id: vehiclePermits.id }).from(vehicleWorkLinks)
    .innerJoin(vehiclePermits, eq(vehiclePermits.id, vehicleWorkLinks.vehicleId))
    .where(and(workLink, isNull(vehicleWorkLinks.releasedAt), eq(vehiclePermits.status, "admitted"))));
  return sql<boolean>`(${interrupted} and ${noAdmittedVehicle})`;
}
