import type { PoolClient } from "pg";
import { createApp } from "./app.js";
import { serverConfig } from "./config.js";
import { openDatabase } from "./db/database.js";
import { createAuth } from "./identity.js";
import { loadVerificationKeys, plantClock } from "./license.js";

const config = serverConfig();
const keys = await loadVerificationKeys(config.keyFile);
const { db, pool } = openDatabase();
let client: PoolClient | undefined;
let closing = false;
let retry: NodeJS.Timeout | undefined;

function scheduleLease() {
  if (!closing) retry = setTimeout(() => { void acquireLease(); }, 2000).unref();
}

async function acquireLease() {
  let candidate: PoolClient | undefined;
  try {
    candidate = await pool.connect();
    const result = await candidate.query<{ acquired: boolean }>("select pg_try_advisory_lock_shared(728641, 3) as acquired");
    if (closing || !result.rows[0]?.acquired) {
      candidate.release(true);
      scheduleLease();
      return;
    }
    client = candidate;
    const lease = candidate;
    lease.once("error", () => {
      client = undefined;
      lease.release(true);
      scheduleLease();
    });
  } catch {
    candidate?.release(true);
    scheduleLease();
  }
}

await acquireLease();
const app = await createApp({
  ...config, db, keys, auth: createAuth(db, config), clock: plantClock(config.timeStatusFile),
  hasLease: () => client !== undefined,
});
app.addHook("onClose", async () => {
  closing = true;
  clearTimeout(retry);
  client?.release(true);
  client = undefined;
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
