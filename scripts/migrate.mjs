import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { databaseUrl, redactDatabaseUrl } from "../server/src/databaseUrl.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const files = (await readdir(path.join(root, "migrations")).catch(() => []))
  .filter((file) => file.endsWith(".sql"))
  .sort();
let url = "";
try {
  url = databaseUrl();
} catch (error) {
  console.error(redactDatabaseUrl(error.message));
  process.exit(1);
}
if (files.length === 0) {
  console.log("migrate: nothing to do");
  process.exit(0);
}
const client = new pg.Client({ connectionString: url });
try {
  await client.connect();
} catch (error) {
  console.error(redactDatabaseUrl(error.message));
  process.exit(1);
}
try {
  await client.query("set lock_timeout = '60s'");
  await client.query("select pg_advisory_lock(7272741)");
  await client.query(
    "create table if not exists schema_migrations (name text primary key, applied_at timestamptz not null default now())"
  );
  const done = new Set(
    (await client.query("select name from schema_migrations")).rows.map((row) => row.name)
  );
  for (const file of files.filter((name) => !done.has(name))) {
    await client.query("begin");
    try {
      await client.query(await readFile(path.join(root, "migrations", file), "utf8"));
      await client.query("insert into schema_migrations (name) values ($1)", [file]);
      await client.query("commit");
      console.log(`migrate: applied ${file}`);
    } catch (error) {
      await client.query("rollback");
      throw error;
    }
  }
} catch (error) {
  console.error(redactDatabaseUrl(error.message));
  process.exitCode = 1;
} finally {
  await client.end();
}
