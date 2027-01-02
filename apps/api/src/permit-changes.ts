import { randomUUID } from "node:crypto";
import type { ServerResponse } from "node:http";
import { sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { Type } from "typebox";
import type { AuthorizeCompanyPermitAccess, AuthorizePermitAccess } from "./daily-permit-access.js";
import type { Database } from "./db/database.js";
import { unavailable } from "./problems.js";

export const permitChangeChannel = "ptw_permit_changes";

const permitWrites = new Set([
  "saveDailyDraft", "submitDailyPermit", "decideDailyPermit", "closeDailyPermit",
  "interveneDailyPermit", "actOnDailyRequest", "actOnVehicleEntry", "createDraftContractor", "saveContractor",
]);
const accessWrites = new Set([
  "createAreaAssignment", "revokeAreaAssignment", "savePermitRole", "deletePermitRole",
  "saveCompanyUser", "disableCompanyUser", "activateCompanyUser", "createPermitArea",
  "editPermitArea", "saveOrganizationUnit", "saveHierarchyLevels", "importLicense",
]);
const permitReads = new Set([
  "listDailyDrafts", "listDailyPermits", "listPermitQueue", "listPermitRequests",
  "readCompanyPermitActivity", "readDailyPermit", "readVehicleEntry", "vehicleEntryOptions", "readNotifications",
]);

export function createPermitChanges() {
  let revision: string = randomUUID();
  let accessRevision = revision;
  const streams = new Set<ServerResponse>();

  function send(stream: ServerResponse) {
    if (stream.writableNeedDrain) stream.destroy();
    else stream.write("data: " + JSON.stringify({ revision, accessRevision }) + "\n\n");
  }

  function close() {
    for (const stream of streams) stream.end();
    streams.clear();
  }

  return {
    currentRevision: () => revision,
    receive(message: string) {
      const [kind, id] = message.split(":");
      if ((kind !== "permits" && kind !== "access") || !id) return;
      revision = id;
      if (kind === "access") accessRevision = id;
      for (const stream of streams) send(stream);
    },
    restart() {
      revision = randomUUID();
      accessRevision = revision;
      close();
    },
    subscribe(stream: ServerResponse) {
      streams.add(stream);
      const heartbeat = setInterval(() => {
        if (stream.writableNeedDrain) stream.destroy();
        else stream.write(": keep-alive\n\n");
      }, 15000);
      // Reauthorize periodically even when the browser stays connected.
      const expiry = setTimeout(() => stream.end(), 60000);
      stream.once("close", () => {
        streams.delete(stream);
        clearInterval(heartbeat);
        clearTimeout(expiry);
      });
      send(stream);
    },
    close,
  };
}

export type PermitChanges = ReturnType<typeof createPermitChanges>;

export function registerPermitChanges(
  app: FastifyInstance, db: Database | undefined, changes: PermitChanges | undefined,
  authorize: AuthorizePermitAccess, authorizeCompany: AuthorizeCompanyPermitAccess,
) {
  if (!db || !changes) return;
  app.addHook("preHandler", async (request, reply) => {
    const operation = request.routeOptions.schema?.operationId;
    if (operation && permitReads.has(operation))
      reply.header("x-ptw-permit-read-revision", changes.currentRevision());
  });
  // A successful handler has committed its transaction before Fastify sends its reply.
  app.addHook("onSend", async (request, reply, payload) => {
    if (reply.statusCode < 200 || reply.statusCode >= 300) return payload;
    const operation = request.routeOptions.schema?.operationId;
    const kind = operation && (accessWrites.has(operation) ? "access" : permitWrites.has(operation) ? "permits" : undefined);
    if (!kind) return payload;
    const id = randomUUID();
    const message = kind + ":" + id;
    try {
      await db.execute(sql`select pg_notify(${permitChangeChannel}, ${message})`);
    } catch {
      // The write has already committed. Refresh browsers connected to this process.
      changes.receive(message);
      request.log.warn("Could not distribute permit cache invalidation");
    }
    reply.header("x-ptw-permit-change", id);
    return payload;
  });

  const streamQuery = Type.Object({ scope: Type.Optional(Type.Literal("company-register")) });
  app.withTypeProvider<import("@fastify/type-provider-typebox").TypeBoxTypeProvider>()
    .get("/api/permit-changes", { schema: { hide: true, querystring: streamQuery } }, async (request, reply) => {
      if (request.query.scope) await authorizeCompany(db, request);
      else await authorize(db, request);
      if (reply.raw.destroyed) throw unavailable();
      reply.hijack();
      for (const [name, value] of Object.entries(reply.getHeaders())) {
        if (value !== undefined) reply.raw.setHeader(name, value);
      }
      reply.raw.setHeader("content-type", "text/event-stream");
      reply.raw.setHeader("cache-control", "no-store");
      reply.raw.writeHead(200);
      changes.subscribe(reply.raw);
    });
  app.addHook("preClose", async () => changes.close());
}
