import { randomUUID } from "node:crypto";
import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";
import { Writable } from "node:stream";
import { and, eq, inArray, sql } from "drizzle-orm";
import { hashPassword } from "better-auth/crypto";
import { authConfig } from "./config.js";
import { lockInstallation, openDatabase } from "./db/database.js";
import { account, administrators, audit, companies, companyHandoffs, dailyPermitRevisions, installations, session, twoFactor, user, vehiclePermits, verification } from "./db/schema.js";
import { createProvisioner } from "./identity.js";
import { Problem } from "./problems.js";

class OperatorInputError extends Error {}
const continuityCommands = ["pause-digital-permits", "fence-restored-permits", "record-paper-permit-event", "reopen-digital-permits"];

async function fields(command: string): Promise<Record<string, unknown>> {
  if (!stdin.isTTY) {
    let buffer = "";
    for await (const chunk of stdin) {
      buffer += chunk.toString();
      if (buffer.length > 12000) throw new OperatorInputError("Operator input is too large");
    }
    let value: unknown;
    try { value = JSON.parse(buffer); }
    catch { throw new OperatorInputError("Supply a JSON object on standard input"); }
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new OperatorInputError("Supply a JSON object on standard input");
    return value as Record<string, unknown>;
  }

  let muted = false;
  const output = new Writable({
    write(chunk, _encoding, callback) {
      if (!muted) stdout.write(chunk);
      callback();
    },
  });
  const prompt = createInterface({ input: stdin, output, terminal: true });
  try {
    if (continuityCommands.includes(command)) return {
      operator: await prompt.question("Operator reference: "),
      lead: await prompt.question("Authorizing plant lead: "),
      reason: await prompt.question("Reason and fallback register reference: "),
      ...(command === "reopen-digital-permits" && {
        verifier: await prompt.question("Person who verified reconciliation: "),
        reconciliation: await prompt.question("Verified reconciliation record reference: "),
      }),
      ...(command === "record-paper-permit-event" && {
        verifier: await prompt.question("Person who verified the paper record: "),
        paper: await prompt.question("Paper permit and event reference: "),
        paperActor: await prompt.question("Authority named on the paper record: "),
        paperTime: await prompt.question("Paper event time with UTC offset: "),
      }),
    };
    const profile = command === "bootstrap"
      ? { company: await prompt.question("Company display name: "), name: await prompt.question("Administrator name: ") }
      : { reason: await prompt.question(command === "recover-admin" ? "Recovery reason: " : "Provider assignment reason: ") };
    const email = await prompt.question("Administrator email: ");
    const operator = await prompt.question("Operator reference: ");
    if (command === "assign-provider-setup") return { ...profile, email, operator };
    stdout.write("New password: ");
    muted = true;
    const password = await prompt.question("");
    stdout.write("\nConfirm password: ");
    const confirm = await prompt.question("");
    stdout.write("\n");
    if (password !== confirm) throw new OperatorInputError("Passwords do not match");
    return { ...profile, email, operator, password };
  } finally {
    prompt.close();
  }
}

function requiredField(input: Record<string, unknown>, key: string, limit: number) {
  const value = input[key];
  if (typeof value !== "string" || !value.trim() || value.trim().length > limit) {
    throw new OperatorInputError(`Enter a valid ${key}`);
  }
  return value.trim();
}

async function continuity(command: string) {
  const input = await fields(command);
  const actor = requiredField(input, "operator", 120);
  const lead = requiredField(input, "lead", 120);
  const reason = requiredField(input, "reason", 500);
  const reopen = command === "reopen-digital-permits";
  const detail: Record<string, string> = { lead, reason };
  if (reopen) {
    detail.verifier = requiredField(input, "verifier", 120);
    detail.reconciliation = requiredField(input, "reconciliation", 500);
  }
  const recording = command === "record-paper-permit-event";
  if (recording) {
    detail.verifier = requiredField(input, "verifier", 120);
    detail.paper = requiredField(input, "paper", 200);
    detail.paperActor = requiredField(input, "paperActor", 120);
    detail.paperTime = requiredField(input, "paperTime", 50);
    if (!/T\d\d:\d\d.*(?:Z|[+-]\d\d:\d\d)$/.test(detail.paperTime) || !Number.isFinite(Date.parse(detail.paperTime)))
      throw new OperatorInputError("Enter the original paper event time as ISO 8601 with an explicit UTC offset");
  }
  const { db, pool } = openDatabase();
  try {
    await db.transaction(async (tx) => {
      await lockInstallation(tx);
      const [installation] = await tx.select().from(installations);
      if (!installation) throw new OperatorInputError("Installation is not provisioned");
      if (reopen && !installation.permitPause) throw new OperatorInputError("Digital permit actions are already open");
      if (recording && !installation.permitPause) throw new OperatorInputError("Pause digital permit actions before recording paper events");
      const restoring = command === "fence-restored-permits";
      if (restoring) {
        const lease = await tx.execute<{ acquired: boolean }>(sql`select pg_try_advisory_xact_lock(728641, 3) as acquired`);
        if (!lease.rows[0]?.acquired) throw new OperatorInputError("Stop the API before fencing a restored installation");
        await tx.delete(session);
        await tx.delete(verification);
        const heldWork = await tx.update(dailyPermitRevisions).set({ status: "legacy_hold", updatedAt: new Date() })
          .where(eq(dailyPermitRevisions.status, "approved")).returning({ id: dailyPermitRevisions.permitId });
        const heldVehicles = await tx.update(vehiclePermits).set({
          status: "held", restoredHold: true, version: sql`${vehiclePermits.version} + 1`, updatedAt: new Date(),
        }).where(inArray(vehiclePermits.status, ["ready", "admitted"])).returning({ id: vehiclePermits.id });
        detail.heldWorkPermits = String(heldWork.length);
        detail.heldVehiclePermits = String(heldVehicles.length);
      }
      if (!recording) await tx.update(installations).set({
        permitPause: reopen ? null : reason,
        ...(restoring && { permitEpoch: randomUUID() }),
      }).where(eq(installations.id, installation.id));
      await tx.insert(audit).values({
        event: "installation." + command.replaceAll("-", "_"), actor, target: installation.id, detail,
      });
    });
    console.log(recording ? "Paper event recorded" : reopen ? "Digital permit actions reopened" : "Digital permit actions paused");
  } finally {
    await pool.end();
  }
}

async function main() {
  const command = process.argv[2];
  if (command && continuityCommands.includes(command)) return continuity(command);
  if (command !== "bootstrap" && command !== "recover-admin" && command !== "assign-provider-setup") {
    throw new OperatorInputError("Use bootstrap, recover-admin, assign-provider-setup, pause-digital-permits, fence-restored-permits, record-paper-permit-event or reopen-digital-permits");
  }
  const config = authConfig();
  const input = await fields(command);
  const email = requiredField(input, "email", 254).toLowerCase();
  const operator = requiredField(input, "operator", 120);
  const password = typeof input.password === "string" ? input.password : "";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new OperatorInputError("Enter a valid administrator email");
  if (command !== "assign-provider-setup" && (password.length < 15 || password.length > 128)) {
    throw new OperatorInputError("Password must be 15–128 characters");
  }
  const { db, pool } = openDatabase();
  try {
    await db.transaction(async (tx) => {
      await lockInstallation(tx);
      const [installation] = await tx.select().from(installations);
      if (command === "bootstrap") {
        if (installation) throw new Problem(409, "ALREADY_BOOTSTRAPPED", "Installation already provisioned");
        const displayName = requiredField(input, "company", 120);
        const name = requiredField(input, "name", 120);
        const companyId = randomUUID();
        const installationId = randomUUID();
        const auth = createProvisioner(tx, config);
        const { user: administrator } = await auth.api.signUpEmail({ body: { name, email, password } });
        await tx.insert(companies).values({ id: companyId, displayName });
        await tx.insert(installations).values({ id: installationId, companyId });
        await tx.insert(administrators).values({ companyId, userId: administrator.id, providerSetup: true });
        await tx.insert(audit).values({
          event: "installation.bootstrapped", actor: operator, target: administrator.id, detail: { installationId, companyId },
        });
        return;
      }

      if (!installation) throw new OperatorInputError("Installation is not provisioned");
      const [administrator] = await tx.select({ id: user.id, providerSetup: administrators.providerSetup })
        .from(user).innerJoin(administrators, eq(administrators.userId, user.id))
        .where(and(eq(administrators.companyId, installation.companyId), eq(user.email, email)));
      if (!administrator) throw new OperatorInputError("No matching installation administrator");
      const reason = requiredField(input, "reason", 500);
      if (command === "assign-provider-setup") {
        const [handoff] = await tx.select().from(companyHandoffs).where(eq(companyHandoffs.companyId, installation.companyId));
        if (handoff?.acceptedAt) throw new OperatorInputError("The client has accepted handoff. The operator cannot restore provider access.");
        if (administrator.providerSetup) return;
        const [existing] = await tx.select().from(administrators).where(and(
          eq(administrators.companyId, installation.companyId), eq(administrators.providerSetup, true),
        ));
        if (existing) throw new OperatorInputError("This installation already has a provider setup administrator");
        await tx.update(administrators).set({ providerSetup: true }).where(and(
          eq(administrators.companyId, installation.companyId), eq(administrators.userId, administrator.id),
        ));
        await tx.insert(audit).values({
          event: "administrator.provider_setup_assigned", actor: operator, target: administrator.id, detail: { reason },
        });
        return;
      }

      const lease = await tx.execute<{ acquired: boolean }>(sql`select pg_try_advisory_xact_lock(728641, 3) as acquired`);
      if (!lease.rows[0]?.acquired) throw new OperatorInputError("Stop the API before running recovery");
      const credential = await tx.update(account).set({ password: await hashPassword(password) })
        .where(and(eq(account.userId, administrator.id), eq(account.providerId, "credential")))
        .returning({ id: account.id });
      if (credential.length !== 1) throw new Error("Administrator credential is missing or ambiguous");
      await tx.update(user).set({ twoFactorEnabled: false }).where(eq(user.id, administrator.id));
      await tx.delete(twoFactor).where(eq(twoFactor.userId, administrator.id));
      await tx.delete(session).where(eq(session.userId, administrator.id));
      const pending = await tx.delete(verification).where(eq(verification.value, administrator.id))
        .returning({ identifier: verification.identifier });
      if (pending.length) {
        await tx.delete(verification).where(inArray(verification.identifier,
          pending.map(({ identifier }) => `2fa-attempts-${identifier}`)));
      }
      await tx.insert(audit).values({
        event: "administrator.recovered", actor: operator, target: administrator.id, detail: { reason },
      });
    });
    console.log({
      bootstrap: "Administrator provisioned",
      "recover-admin": "Administrator recovered",
      "assign-provider-setup": "Provider setup administrator assigned",
    }[command]);
  } finally {
    await pool.end();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Problem ? `${error.code}: ${error.message}` :
    error instanceof OperatorInputError ? error.message : "Operator command failed; no changes were committed");
  process.exitCode = 1;
});
