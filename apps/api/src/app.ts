import Fastify from "fastify";
import swagger from "@fastify/swagger";
import fastifyStatic from "@fastify/static";
import { Type } from "typebox";
import { databaseReady } from "./db/database.js";
import { registerAuth } from "./identity.js";
import { Problem, problemResponse, requireOrigin, unavailable } from "./problems.js";
import { registerSetup, type SetupContext } from "./setup.js";

type Runtime = SetupContext & { webRoot: string; hasLease: () => boolean };

export async function createApp(runtime?: Runtime) {
  const app = Fastify({
    logger: runtime ? { redact: ["req.headers.cookie", "req.headers.authorization", "res.headers.set-cookie"] } : false,
    bodyLimit: 20000,
    ajv: { customOptions: { removeAdditional: false, coerceTypes: false } },
  });
  await app.register(swagger, {
    openapi: { openapi: "3.2.1", info: { title: "Permit to Work", version: "1.0.0" } },
  });

  app.setErrorHandler((error, request, reply) => {
    const failure = error instanceof Error ? error as Error & { statusCode?: number; code?: string; validation?: unknown } : undefined;
    let problem = new Problem(500, "UNEXPECTED_ERROR", "The request could not be completed");
    if (error instanceof Problem) problem = error;
    else if (failure?.validation) problem = new Problem(400, "INVALID_INPUT", "Check the supplied values");
    else if (failure?.statusCode === 400) problem = new Problem(400, "INVALID_REQUEST", "The request is invalid");
    else if (failure?.statusCode === 413) problem = new Problem(413, "REQUEST_TOO_LARGE", "The file or request is too large");
    else if (failure?.statusCode === 415) problem = new Problem(415, "INVALID_CONTENT_TYPE", "Use a JSON request");
    else if (failure?.code?.startsWith("08") || ["ECONNREFUSED", "57P01", "ENOTFOUND"].includes(failure?.code ?? "")) {
      problem = unavailable();
    }
    if (problem.status >= 500) {
      request.log.warn({ status: problem.status, fault: failure?.code ?? failure?.name }, "Request could not complete");
    }
    return reply.code(problem.status).type("application/problem+json").send({
      type: "about:blank",
      title: problem.message,
      status: problem.status,
      code: problem.code,
    });
  });

  app.setNotFoundHandler(async () => {
    throw new Problem(404, "NOT_FOUND", "Not found");
  });

  app.addHook("onRequest", async (request, reply) => {
    reply.header("x-content-type-options", "nosniff");
    reply.header("referrer-policy", "no-referrer");
    reply.header("x-frame-options", "DENY");
    if (!request.url.startsWith("/api/")) return;
    reply.header("cache-control", "no-store");
    if (!runtime || request.url.startsWith("/api/health/")) return;
    if (!runtime.hasLease()) throw unavailable();
    if (!["POST", "PUT", "PATCH", "DELETE"].includes(request.method)) return;
    requireOrigin(request.headers.origin, runtime.origin);
    if (!await databaseReady(runtime.db)) throw unavailable();
  });

  app.get("/api/health/live", {
    schema: { operationId: "readLiveness", response: { 200: Type.Object({ live: Type.Literal(true) }) } },
  }, async () => ({ live: true }));

  app.get("/api/health/ready", {
    schema: { operationId: "readReadiness", response: { 200: Type.Object({ ready: Type.Literal(true) }), 503: problemResponse } },
  }, async () => {
    if (!runtime?.hasLease() || !await databaseReady(runtime.db)) throw unavailable();
    return { ready: true };
  });

  registerSetup(app, runtime);
  if (runtime) {
    registerAuth(app, runtime.db, runtime.auth, runtime.origin);
    await app.register(fastifyStatic, {
      root: runtime.webRoot,
      wildcard: false,
      index: false,
      cacheControl: false,
      setHeaders: (reply, path) => {
        reply.header("Cache-Control", path.includes("/assets/") ? "public, max-age=31536000, immutable" : "no-cache");
      },
    });
    for (const path of ["/", "/onboarding", "/workspace", "/user-activation"]) {
      app.get(path, { schema: { hide: true } }, async (_request, reply) => {
        return reply.sendFile("index.html", { cacheControl: false });
      });
    }
  }
  return app;
}
