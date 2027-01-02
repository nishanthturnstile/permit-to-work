import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { readMigrationFiles } from "drizzle-orm/migrator";
import { migrationConfig, openDatabase } from "./db/database.js";

const { pool } = openDatabase();
try {
  const client = await pool.connect();
  try {
    await client.query("select pg_advisory_lock(728641, 1)");
    const expected = readMigrationFiles(migrationConfig);
    const { rows: [history] } = await client.query<{ present: boolean }>(
      "select to_regclass('ptw_meta.__drizzle_migrations') is not null as present",
    );
    if (!history) throw new Error("Could not read the installed migration history");
    const applied = history.present ? (await client.query<{ hash: string; created_at: string }>(
      "select hash, created_at from ptw_meta.__drizzle_migrations order by created_at, id",
    )).rows : [];
    if (expected.length === 0 || applied.some((entry, index) =>
      entry.hash !== expected[index]?.hash || Number(entry.created_at) !== expected[index]?.folderMillis)) {
      throw new Error("Installed migration history is incompatible with this image");
    }
    if (process.argv.includes("--check")) {
      console.log(applied.length === expected.length ? "current" : "pending");
    } else {
      await migrate(drizzle(client), migrationConfig);
      console.log("Migrations applied");
    }
  } finally {
    try {
      await client.query("select pg_advisory_unlock(728641, 1)");
    } finally {
      client.release();
    }
  }
} finally {
  await pool.end();
}
