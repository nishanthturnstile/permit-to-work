import type { PoolClient } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { createApp } from "./app.js";
import { createPermitChanges, permitChangeChannel } from "./permit-changes.js";
import { mfaRequired, serverConfig } from "./config.js";
import { databaseReady, openDatabase } from "./db/database.js";
import { authenticationPolicy, session, verification } from "./db/schema.js";
import { createAuth } from "./identity.js";
import { loadVerificationKeys, plantClock } from "./license.js";

const config = serverConfig();
const requireMfa = mfaRequired();
const keys = await loadVerificationKeys(config.keyFile);
const { db, pool } = openDatabase();
const permitChanges = createPermitChanges();
let client: PoolClient | undefined;
let closing = false;
let retry: NodeJS.Timeout | undefined;

function scheduleLease() {
  if (!closing) retry = setTimeout(() => { void acquireLease(); }, 2000).unref();
}

async function acquirePolicyLease(candidate: PoolClient) {
  const shared = await candidate.query<{ acquired: boolean }>("select pg_try_advisory_lock_shared(728641, 3) as acquired");
  if (!shared.rows[0]?.acquired) return false;

  const leaseDb = drizzle(candidate);
  const [policy] = await leaseDb.select().from(authenticationPolicy);
  if (policy?.mfaRequired === requireMfa) return true;

  // A policy transition requires all other API processes to release their shared lease.
  await candidate.query("select pg_advisory_unlock_shared(728641, 3)");
  const exclusive = await candidate.query<{ acquired: boolean }>("select pg_try_advisory_lock(728641, 3) as acquired");
  if (!exclusive.rows[0]?.acquired || !await databaseReady(leaseDb)) return false;

  await leaseDb.transaction(async tx => {
    const [current] = await tx.select().from(authenticationPolicy);
    if (current?.mfaRequired === requireMfa) return;
    await tx.delete(session);
    await tx.delete(verification);
    await tx.insert(authenticationPolicy).values({ mfaRequired: requireMfa }).onConflictDoUpdate({
      target: authenticationPolicy.singleton,
      set: { mfaRequired: requireMfa },
    });
  });
  await candidate.query("select pg_advisory_lock_shared(728641, 3)");
  await candidate.query("select pg_advisory_unlock(728641, 3)");
  return true;
}

async function acquireLease() {
  let candidate: PoolClient | undefined;
  try {
    candidate = await pool.connect();
    const lease = candidate;
    let leaseFailed = false;
    lease.on("error", () => {
      leaseFailed = true;
      if (client !== lease) return;
      client = undefined;
      permitChanges.restart();
      lease.release(true);
      scheduleLease();
    });
    const acquired = await acquirePolicyLease(candidate);
    if (closing || leaseFailed || !acquired) {
      candidate.release(true);
      scheduleLease();
      return;
    }
    lease.on("notification", ({ channel, payload }) => {
      if (channel === permitChangeChannel && payload) permitChanges.receive(payload);
    });
    await lease.query("listen " + permitChangeChannel);
    if (closing || leaseFailed) {
      candidate.release(true);
      scheduleLease();
      return;
    }
    client = candidate;
  } catch {
    candidate?.release(true);
    scheduleLease();
  }
}

await acquireLease();
const app = await createApp({
  ...config, db, keys, permitChanges, auth: createAuth(db, config), clock: plantClock(config.timeStatusFile),
  hasLease: () => client !== undefined,
});
app.addHook("onClose", async () => {
  closing = true;
  clearTimeout(retry);
  const lease = client;
  client = undefined;
  lease?.release(true);
  await pool.end();
});
const stop = async () => { await app.close(); };
process.once("SIGTERM", stop);
process.once("SIGINT", stop);

try {
  await app.listen({ host: "0.0.0.0", port: config.port });
} catch (error) {
  await app.close();
  throw error;
}
