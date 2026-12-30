import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { migrationConfig, openDatabase } from "./db/database.js";

const { pool } = openDatabase();
try {
  const client = await pool.connect();
  try {
    await client.query("select pg_advisory_lock(728641, 1)");
    await migrate(drizzle(client), migrationConfig);
  } finally {
    try {
      await client.query("select pg_advisory_unlock(728641, 1)");
    } finally {
      client.release();
    }
  }
  console.log("Migrations applied");
} finally {
  await pool.end();
}
