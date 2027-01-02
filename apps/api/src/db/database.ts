import { drizzle } from "drizzle-orm/node-postgres";
import { readMigrationFiles } from "drizzle-orm/migrator";
import { getTableColumns, getTableName, is, sql, Table } from "drizzle-orm";
import pg from "pg";
import { databaseConfig, migrationFolder } from "../config.js";
import * as schema from "./schema.js";

export function openDatabase() {
  const pool = new pg.Pool(databaseConfig());
  pool.on("error", () => console.error("A PostgreSQL connection closed unexpectedly"));
  return { pool, db: drizzle(pool, { schema }) };
}

export type Database = ReturnType<typeof openDatabase>["db"];
export type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];
export type Reader = Database | Transaction;

export const migrationConfig = {
  migrationsFolder: migrationFolder,
  migrationsSchema: "ptw_meta",
};
const expectedMigrations = () => readMigrationFiles(migrationConfig).map((file) => file.hash);
const productTables = Object.values(schema).filter((entry) => is(entry, Table));

export async function databaseReady(db: Pick<Database, "execute">) {
  try {
    const expected = expectedMigrations();
    const { rows } = await db.execute<{ hash: string }>(
      sql`select hash from ptw_meta.__drizzle_migrations order by created_at, id`,
    );
    if (!expected.length || rows.length !== expected.length ||
        rows.some((row, index) => row.hash !== expected[index])) return false;
    const catalog = await db.execute<{ table: string; column: string; type: string; not_null: boolean }>(sql`
      select c.relname as "table", a.attname as "column", format_type(a.atttypid, a.atttypmod) as type,
             a.attnotnull as not_null
      from pg_attribute a join pg_class c on c.oid = a.attrelid
      join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind in ('r', 'p') and a.attnum > 0 and not a.attisdropped
    `);
    const columns = new Map(catalog.rows.map((column) => [`${column.table}.${column.column}`, column]));
    return productTables.every((table) => Object.values(getTableColumns(table)).every((column) => {
      const installed = columns.get(`${getTableName(table)}.${column.name}`);
      const type = column.getSQLType();
      return installed?.type === (type === "timestamp" ? "timestamp without time zone" : type) &&
        installed?.not_null === column.notNull;
    }));
  } catch {
    return false;
  }
}

export function lockInstallation(tx: Transaction) {
  return tx.execute(sql`select pg_advisory_xact_lock(728641, 2)`);
}
