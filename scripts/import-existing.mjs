// Import server/library from git blobs. Default ref is main. Does not read the working tree.
// Prints counts and digests only.
import { createHash } from "node:crypto";
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import pg from "pg";
import { describeStoredFile } from "../server/src/storedFile.js";

const EXPECTED_FILES = 146;
const EXPECTED_BYTES = 35104837;
const EXPECTED_DIGEST = "4db1b0acd8f398770582bff2398916e17ade1e6b4b5d720a59145453af330cff";
const SKIP_TABLES = new Set([
  "events",
  "party_access_tokens",
  "outbound_emails",
  "sessions",
  "schema_migrations",
  "stored_files",
]);
const SECRET_COLUMNS = new Set(["password_hash", "smtp_pass"]);
// Columns the server passes to readBytes or ensureStored.
const FILE_FIELDS = new Set([
  "storage_ref",
  "docx_ref",
  "preview_ref",
  "source_url",
  "signature_ref",
  "dd_storage_ref",
  "dd_signature_ref",
  "baked_clean_ref",
  "signature_asset_ref",
]);

function sha256(value) {
  return createHash("sha256").update(value).digest("hex");
}

function digestIds(ids) {
  return sha256(ids.map((id) => String(id)).sort().join("\n"));
}

function storageRef(value) {
  return String(value ?? "")
    .replace(/^local:\/\//, "")
    .replace(/\\/g, "/")
    .replace(/^\/+/, "");
}

function loadEnv(file) {
  const env = {};
  for (const line of readFileSync(file, "utf8").split(/\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq < 1) continue;
    const key = trimmed.slice(0, eq).trim();
    let value = trimmed.slice(eq + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    env[key] = value;
  }
  return env;
}

function git(args, binary = false) {
  return new Promise((resolve, reject) => {
    const child = spawn("git", args, { cwd: process.cwd(), windowsHide: true });
    const chunks = [];
    let errorText = "";
    child.stdout.on("data", (chunk) => chunks.push(chunk));
    child.stderr.on("data", (chunk) => {
      errorText += chunk;
    });
    child.on("close", (code) => {
      if (code !== 0) {
        reject(new Error("git exit " + code));
        return;
      }
      const buf = Buffer.concat(chunks);
      resolve(binary ? buf : buf.toString("utf8"));
    });
  });
}

function gitBlobs(specs) {
  return new Promise((resolve, reject) => {
    const child = spawn("git", ["cat-file", "--batch"], { cwd: process.cwd(), windowsHide: true });
    let buf = Buffer.alloc(0);
    const blobs = [];
    let pending = specs.length;
    child.stdout.on("data", (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      while (pending > 0) {
        const nl = buf.indexOf(0x0a);
        if (nl < 0) return;
        const header = buf.slice(0, nl).toString("utf8");
        if (header.endsWith(" missing")) {
          blobs.push(null);
          buf = buf.slice(nl + 1);
          pending -= 1;
          continue;
        }
        const size = Number(header.split(" ").pop());
        if (!Number.isFinite(size) || buf.length < nl + 1 + size + 1) return;
        blobs.push(buf.slice(nl + 1, nl + 1 + size));
        buf = buf.slice(nl + 1 + size + 1);
        pending -= 1;
      }
    });
    child.on("close", (code) => {
      if (code !== 0 || blobs.length !== specs.length) reject(new Error("git cat-file exit " + code));
      else resolve(blobs);
    });
    child.stdin.write(specs.join("\n") + "\n");
    child.stdin.end();
  });
}

function quoteIdent(name) {
  if (!/^[a-z_][a-z0-9_]*$/i.test(name)) throw new Error("invalid identifier");
  return `"${name}"`;
}

function fail(message) {
  console.log("import_failed: " + message);
  process.exit(1);
}

async function main() {
  const dryRun = process.argv.includes("--dry-run");
  const ref = process.argv.slice(2).find((arg) => arg !== "--dry-run") || "main";
  const listed = (await git(["ls-tree", "-r", "--name-only", ref, "server/library/files"]))
    .split(/\n/)
    .filter(Boolean);
  const blobs = await gitBlobs(listed.map((rel) => ref + ":" + rel));
  const files = [];
  const hashes = [];
  let total = 0;
  for (let i = 0; i < listed.length; i += 1) {
    const blob = blobs[i];
    if (!blob) fail("missing git blob");
    const ref = storageRef(listed[i].slice("server/library/files/".length));
    if (!ref || ref.includes("..")) fail("invalid storage ref");
    const described = describeStoredFile(blob, ref);
    total += described.byteSize;
    hashes.push(described.sha256);
    files.push({ ref, described });
  }
  const digest = digestIds(hashes);
  console.log("blob_files=" + files.length);
  console.log("blob_total_bytes=" + total);
  console.log("blob_hashes_sha256=" + digest);
  if (files.length !== EXPECTED_FILES || total !== EXPECTED_BYTES || digest !== EXPECTED_DIGEST) {
    fail("blob digest does not match the checked git copy");
  }
  const refs = new Set(files.map((file) => file.ref));
  if (refs.size !== files.length) fail("duplicate storage ref");

  const recordsRaw = await git(["show", `${ref}:server/library/records.json`], true);
  const saved = JSON.parse(recordsRaw.toString("utf8"));
  const tables = saved.tables || {};
  const fileRefs = new Set();
  let recordsMissing = 0;
  for (const [table, rows] of Object.entries(tables)) {
    if (!Array.isArray(rows) || SKIP_TABLES.has(table)) continue;
    for (const row of rows) {
      if (!row || typeof row !== "object") continue;
      let missing = false;
      for (const [key, value] of Object.entries(row)) {
        if (!FILE_FIELDS.has(key) || value == null || value === "") continue;
        const ref = storageRef(value);
        if (!ref || ref.includes("..") || ref.includes("://")) continue;
        if (refs.has(ref)) fileRefs.add(ref);
        else missing = true;
      }
      if (missing) recordsMissing += 1;
    }
  }
  console.log("referenced_files=" + fileRefs.size);
  console.log("unreferenced_files=" + (refs.size - fileRefs.size));
  console.log("records_missing_file=" + recordsMissing);
  console.log("git_ref=" + ref);
  if (dryRun) {
    console.log("dry_run=true");
    return;
  }

  const env = loadEnv(path.join(process.cwd(), ".env.local"));
  const connectionString = env.DATABASE_URL_UNPOOLED?.trim() || env.DATABASE_URL?.trim() || "";
  if (!connectionString) fail("DATABASE_URL is not set");
  const client = new pg.Client({ connectionString, connectionTimeoutMillis: 20000, statement_timeout: 120000 });
  await client.connect();
  try {
    await client.query("SET default_transaction_read_only = on");
    const schema = await client.query(
      `SELECT table_name, column_name, is_nullable, column_default
       FROM information_schema.columns
       WHERE table_schema = 'public'
       ORDER BY table_name, ordinal_position`
    );
    const columns = new Map();
    for (const row of schema.rows) {
      if (!columns.has(row.table_name)) columns.set(row.table_name, new Map());
      columns.get(row.table_name).set(row.column_name, row);
    }
    const problems = [];
    for (const [table, rows] of Object.entries(tables)) {
      if (!Array.isArray(rows) || SKIP_TABLES.has(table)) continue;
      if (!columns.has(table)) {
        problems.push(table + " missing_table");
        continue;
      }
      const known = columns.get(table);
      const seen = new Set();
      for (const row of rows) {
        if (!row || typeof row !== "object") continue;
        for (const key of Object.keys(row)) {
          if (SECRET_COLUMNS.has(key) || seen.has(key)) continue;
          seen.add(key);
          if (!known.has(key)) problems.push(table + "." + key);
        }
      }
    }
    if (problems.length) fail("unknown column " + problems.sort().join(","));

    const before = await counts(client);
    console.log("before");
    printCounts(before);

    const pkRows = await client.query(
      `SELECT tc.table_name, kcu.column_name
       FROM information_schema.table_constraints tc
       JOIN information_schema.key_column_usage kcu
         ON tc.constraint_name = kcu.constraint_name
        AND tc.table_schema = kcu.table_schema
       WHERE tc.table_schema = 'public' AND tc.constraint_type = 'PRIMARY KEY'
       ORDER BY tc.table_name, kcu.ordinal_position`
    );
    const primaryKeys = new Map();
    for (const row of pkRows.rows) {
      if (!primaryKeys.has(row.table_name)) primaryKeys.set(row.table_name, []);
      primaryKeys.get(row.table_name).push(row.column_name);
    }
    const fkRows = await client.query(
      `SELECT tc.table_name AS child, ccu.table_name AS parent
       FROM information_schema.table_constraints tc
       JOIN information_schema.constraint_column_usage ccu
         ON tc.constraint_name = ccu.constraint_name
        AND tc.table_schema = ccu.table_schema
       WHERE tc.table_schema = 'public' AND tc.constraint_type = 'FOREIGN KEY'`
    );
    const importing = Object.keys(tables).filter((table) => Array.isArray(tables[table]) && !SKIP_TABLES.has(table) && columns.has(table));
    const importingSet = new Set(importing);
    const deps = new Map(importing.map((table) => [table, new Set()]));
    for (const row of fkRows.rows) {
      if (row.child === row.parent) continue;
      if (deps.has(row.child) && importingSet.has(row.parent)) deps.get(row.child).add(row.parent);
    }
    const order = [];
    const pending = new Map([...deps].map(([table, parents]) => [table, new Set(parents)]));
    while (pending.size) {
      const ready = [...pending].filter(([, parents]) => parents.size === 0).map(([table]) => table).sort();
      if (!ready.length) fail("foreign key cycle");
      for (const table of ready) {
        order.push(table);
        pending.delete(table);
        for (const parents of pending.values()) parents.delete(table);
      }
    }

    const probe = describeStoredFile(Buffer.from("hash-probe"), "probe.txt");
    const compared = await client.query("SELECT encode(sha256($1::bytea), 'hex') AS hash", [probe.bytes]);
    if (compared.rows[0].hash !== probe.sha256) fail("hash function mismatch");

    await client.query("SET default_transaction_read_only = off");
    await client.query("BEGIN");
    const createdAt = (await git(["log", "-1", "--format=%cI", ref])).trim();
    for (const table of order) {
      const pk = primaryKeys.get(table) || [];
      if (!pk.length) fail(table + " has no primary key");
      const known = columns.get(table);
      for (const row of tables[table]) {
        if (!row || typeof row !== "object") fail(table + " has a row that is not an object");
        const values = {};
        for (const [key, value] of Object.entries(row)) {
          if (SECRET_COLUMNS.has(key)) continue;
          if (!known.has(key)) fail("unknown column " + table + "." + key);
          values[key] = value === undefined ? null : value;
        }
        if (table === "users") values.password_hash = "";
        for (const key of pk) {
          if (values[key] == null || values[key] === "") fail(table + " row is missing primary key " + key);
        }
        for (const [key, info] of known) {
          if (pk.includes(key) || SECRET_COLUMNS.has(key) || key in values) continue;
          if (info.is_nullable === "NO" && info.column_default == null) {
            fail(table + " row is missing required column " + key);
          }
        }
        const names = Object.keys(values);
        const updates = names.filter((key) => !pk.includes(key) && key !== "password_hash" && key !== "smtp_pass");
        const text =
          `INSERT INTO ${quoteIdent(table)} (${names.map(quoteIdent).join(", ")}) VALUES (${names.map((_, i) => "$" + (i + 1)).join(", ")}) ` +
          `ON CONFLICT (${pk.map(quoteIdent).join(", ")}) DO UPDATE SET ` +
          (updates.length ? updates.map((key) => `${quoteIdent(key)} = EXCLUDED.${quoteIdent(key)}`).join(", ") : `${quoteIdent(pk[0])} = EXCLUDED.${quoteIdent(pk[0])}`);
        try {
          await client.query(text, names.map((key) => values[key]));
        } catch (error) {
          fail(table + " " + [error.code, error.constraint, error.column].filter(Boolean).join(" "));
        }
      }
    }

    for (const file of files) {
      try {
        await client.query(
          `INSERT INTO stored_files (storage_ref, bytes, created_at, mime_type, byte_size, sha256)
           VALUES ($1, $2, $3, $4, $5, $6)
           ON CONFLICT (storage_ref) DO UPDATE
             SET bytes = EXCLUDED.bytes,
                 created_at = EXCLUDED.created_at,
                 mime_type = EXCLUDED.mime_type,
                 byte_size = EXCLUDED.byte_size,
                 sha256 = EXCLUDED.sha256
           WHERE stored_files.sha256 IS DISTINCT FROM EXCLUDED.sha256`,
          [file.ref, file.described.bytes, createdAt, file.described.mimeType, file.described.byteSize, file.described.sha256]
        );
      } catch (error) {
        fail("stored_files " + [error.code, error.constraint, error.column].filter(Boolean).join(" "));
      }
    }

    const check = await client.query("SELECT bytes, sha256, byte_size FROM stored_files");
    if (check.rows.length !== EXPECTED_FILES) fail("stored file count " + check.rows.length);
    let mismatches = 0;
    for (const row of check.rows) {
      const body = Buffer.isBuffer(row.bytes) ? row.bytes : Buffer.from(row.bytes);
      if (sha256(body) !== row.sha256 || body.length !== Number(row.byte_size)) mismatches += 1;
    }
    if (mismatches) fail("sha256 mismatches " + mismatches);
    await client.query("COMMIT");

    const after = await counts(client);
    console.log("after");
    printCounts(after);
    console.log("sha256_mismatches=0");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    fail([error.code, error.constraint, error.column, error.table].filter(Boolean).join(" ") || "database read failed");
  } finally {
    await client.end();
  }
}

async function counts(client) {
  const tables = await client.query(
    `SELECT table_name FROM information_schema.tables
     WHERE table_schema = 'public' AND table_type = 'BASE TABLE' AND table_name <> 'schema_migrations'
     ORDER BY table_name`
  );
  const out = [];
  for (const { table_name: name } of tables.rows) {
    const count = await client.query(`SELECT count(*)::int AS n FROM ${quoteIdent(name)}`);
    out.push([name, Number(count.rows[0].n)]);
  }
  const files = await client.query("SELECT count(*)::int AS n, COALESCE(sum(octet_length(bytes)), 0)::bigint AS bytes FROM stored_files");
  return { tables: out, files: Number(files.rows[0].n), file_bytes: Number(files.rows[0].bytes) };
}

function printCounts(report) {
  for (const [name, n] of report.tables) {
    if (n) console.log(name + "=" + n);
  }
  console.log("stored_files_rows=" + report.files);
  console.log("stored_files_bytes=" + report.file_bytes);
}

main().catch(() => fail("import failed"));
