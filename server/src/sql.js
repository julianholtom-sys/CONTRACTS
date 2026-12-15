import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import pg from "pg";

const databaseUrl = process.env.DATABASE_URL?.trim() ?? "";
// The platform sets CURSOR_APP_ID wherever the app is published, and nowhere else.
const published = (process.env.CURSOR_APP_ID?.trim() ?? "") !== "";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const migrationsDir = path.join(root, "migrations");
// On globalThis, not in module variables: a reloaded module must share one database.
const cache = globalThis;

export async function querySql(text, params = []) {
  if (databaseUrl !== "") {
    cache.dbPool ??= new pg.Pool({ connectionString: databaseUrl, max: 5 });
    const result = await cache.dbPool.query(text, params);
    return { rows: result.rows, changes: result.rowCount || 0 };
  }
  const building =
    process.env.npm_lifecycle_event === "build" || process.env.NEXT_PHASE === "phase-production-build";
  if (published && !building) {
    throw new Error("DATABASE_URL is not set: declare the database in cursor-app.json and publish again");
  }
  cache.dbLocal ??= startLocal().catch((error) => {
    cache.dbLocal = undefined;
    throw error;
  });
  const result = await (await cache.dbLocal).query(text, params);
  return { rows: result.rows, changes: result.affectedRows ?? result.rowCount ?? 0 };
}

export async function sql(text, params = []) {
  return (await querySql(text, params)).rows;
}

export async function execSql(text) {
  if (databaseUrl !== "") {
    cache.dbPool ??= new pg.Pool({ connectionString: databaseUrl, max: 5 });
    await cache.dbPool.query(text);
    return;
  }
  const building =
    process.env.npm_lifecycle_event === "build" || process.env.NEXT_PHASE === "phase-production-build";
  if (published && !building) {
    throw new Error("DATABASE_URL is not set: declare the database in cursor-app.json and publish again");
  }
  cache.dbLocal ??= startLocal().catch((error) => {
    cache.dbLocal = undefined;
    throw error;
  });
  await (await cache.dbLocal).exec(text);
}

async function startLocal() {
  // One process owns this folder. The published host uses DATABASE_URL instead.
  const db = new PGlite(path.join(root, ".pglite"));
  try {
    await db.exec("create table if not exists schema_migrations (name text primary key)");
    const done = new Set(
      (await db.query("select name from schema_migrations")).rows.map((row) => row.name)
    );
    const files = (await readdir(migrationsDir).catch(() => []))
      .filter((file) => file.endsWith(".sql"))
      .sort();
    for (const file of files.filter((name) => !done.has(name))) {
      const migration = await readFile(path.join(migrationsDir, file), "utf8");
      await db.transaction(async (tx) => {
        await tx.exec(migration);
        await tx.query("insert into schema_migrations (name) values ($1)", [file]);
      });
    }
    return db;
  } catch (error) {
    await db.close().catch(() => undefined);
    throw error;
  }
}
