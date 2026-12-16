// Read-only reconciliation report. Prints JSON to stdout. Never writes rows.
// Usage: node scripts/reconcile-report.mjs pglite
//        node scripts/reconcile-report.mjs DATABASE_URL
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import pg from "pg";
import { databaseUrl, redactDatabaseUrl } from "../server/src/databaseUrl.js";

const SECRET_COLUMNS = new Set(["password", "password_hash", "smtp_pass", "token_hash"]);
const SKIP_TABLES = new Set(["sessions"]);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function sha256(text) {
  return createHash("sha256").update(text).digest("hex");
}

function digestIds(ids) {
  const sorted = ids.map((id) => String(id)).sort();
  return sha256(sorted.join("\n"));
}

function asBuffer(value) {
  if (value == null) return Buffer.alloc(0);
  if (Buffer.isBuffer(value)) return value;
  if (value instanceof Uint8Array) return Buffer.from(value);
  return Buffer.from(value);
}

function quoteIdent(name) {
  if (!/^[a-z_][a-z0-9_]*$/i.test(name)) throw new Error("invalid identifier");
  return `"${name}"`;
}

function fail(error) {
  process.stdout.write(`${JSON.stringify({ error })}\n`);
  process.exit(1);
}

async function openSource(source) {
  if (source === "pglite") {
    const original = path.join(root, ".pglite");
    if (!fs.existsSync(original)) fail("pglite data directory is missing");
    // Opening PGlite checkpoints the directory it is pointed at. Read a temp copy.
    const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "reconcile-"));
    const copy = path.join(scratch, "pglite");
    fs.cpSync(original, copy, { recursive: true });
    fs.rmSync(path.join(copy, "postmaster.pid"), { force: true });
    const db = new PGlite(copy);
    await db.exec("SET default_transaction_read_only = on");
    return {
      source: "pglite",
      query: (text, params = []) => db.query(text, params).then((result) => result.rows),
      close: async () => {
        await db.close();
        fs.rmSync(scratch, { recursive: true, force: true });
      },
    };
  }
  if (source === "DATABASE_URL") {
    let connectionString = "";
    try {
      connectionString = databaseUrl();
    } catch (error) {
      fail(redactDatabaseUrl(error.message));
    }
    const client = new pg.Client({ connectionString });
    try {
      await client.connect();
      await client.query("SET default_transaction_read_only = on");
    } catch (error) {
      await client.end().catch(() => undefined);
      fail(redactDatabaseUrl(error.message) || "database read failed");
    }
    return {
      source: "DATABASE_URL",
      query: async (text, params = []) => (await client.query(text, params)).rows,
      close: () => client.end(),
    };
  }
  fail("source must be pglite or DATABASE_URL");
}

async function main() {
  const sourceName = process.argv[2] || "";
  const db = await openSource(sourceName);
  try {
    const tables = await db.query(
      `SELECT table_name AS name
       FROM information_schema.tables
       WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
       ORDER BY table_name`
    );
    const report = { source: db.source, tables: [] };
    for (const { name } of tables) {
      if (!/^[a-z_][a-z0-9_]*$/i.test(name) || SKIP_TABLES.has(name)) continue;
      const columns = await db.query(
        `SELECT column_name AS name
         FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = $1
         ORDER BY ordinal_position`,
        [name]
      );
      const columnNames = new Set(columns.map((column) => column.name));
      const keys = (
        await db.query(
          `SELECT kcu.column_name AS name
           FROM information_schema.table_constraints tc
           JOIN information_schema.key_column_usage kcu
             ON tc.constraint_name = kcu.constraint_name
            AND tc.table_schema = kcu.table_schema
           WHERE tc.table_schema = 'public'
             AND tc.table_name = $1
             AND tc.constraint_type = 'PRIMARY KEY'
           ORDER BY kcu.ordinal_position`,
          [name]
        )
      )
        .map((column) => column.name)
        .filter((column) => columnNames.has(column) && !SECRET_COLUMNS.has(column));

      if (name === "stored_files") {
        const blobs = await db.query(`SELECT bytes FROM ${quoteIdent(name)}`);
        const hashes = [];
        let total = 0;
        for (const row of blobs) {
          const body = asBuffer(row.bytes);
          total += body.length;
          hashes.push(sha256(body));
        }
        report.stored_files = {
          rows: blobs.length,
          total_bytes: total,
          hashes_sha256: digestIds(hashes),
        };
        continue;
      }

      const timeColumn = columnNames.has("updated_at")
        ? "updated_at"
        : columnNames.has("created_at")
          ? "created_at"
          : "";
      const selected = [...keys];
      if (timeColumn) selected.push(timeColumn);
      if (!selected.length) {
        const countRows = await db.query(`SELECT count(*)::int AS n FROM ${quoteIdent(name)}`);
        report.tables.push({
          table: name,
          rows: Number(countRows[0]?.n || 0),
          newest: null,
          ids_sha256: digestIds([]),
        });
        continue;
      }
      const rows = await db.query(
        `SELECT ${selected.map(quoteIdent).join(", ")} FROM ${quoteIdent(name)}`
      );
      let newest = null;
      const ids = [];
      for (const row of rows) {
        ids.push(keys.map((key) => String(row[key] ?? "")).join("|"));
        if (timeColumn && row[timeColumn] && String(row[timeColumn]) > String(newest ?? "")) {
          newest = String(row[timeColumn]);
        }
      }
      const entry = {
        table: name,
        rows: rows.length,
        newest,
        ids_sha256: digestIds(ids),
      };
      if (name === "events" && columnNames.has("ip")) {
        const counted = await db.query(
          `SELECT count(*)::int AS n
           FROM ${quoteIdent(name)}
           WHERE ip IS NOT NULL AND length(btrim(ip)) > 0`
        );
        entry.rows_with_ip = Number(counted[0]?.n || 0);
        report.events = {
          rows: entry.rows,
          rows_with_ip: entry.rows_with_ip,
        };
      }
      report.tables.push(entry);
    }
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  } catch {
    fail("database read failed");
  } finally {
    await db.close();
  }
}

main();
