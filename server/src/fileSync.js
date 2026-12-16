import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { timingSafeEqual } from "node:crypto";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { DATA_DIR, db, sha256 } from "./db.js";
import { absolutePath, readBytes, saveStoredRef } from "./storage.js";

const SKIP = new Set([
  "schema_migrations",
  "sessions",
  "webhook_endpoints",
  "webhook_deliveries",
  "stored_files",
]);
const PORT = Number(process.env.ATTEST_SYNC_PORT || 8793);
const FILE_ROOT = path.join(DATA_DIR, "files");
const TOKEN_FILE = path.join(DATA_DIR, "sync-token");
const PEER_FILE = path.join(DATA_DIR, "peer-url");

function token() {
  if (process.env.ATTEST_SYNC_TOKEN) return process.env.ATTEST_SYNC_TOKEN.trim();
  try {
    return fs.readFileSync(TOKEN_FILE, "utf8").trim();
  } catch {
    return "";
  }
}

function peerUrl() {
  if (process.env.ATTEST_PEER_URL) return process.env.ATTEST_PEER_URL.trim().replace(/\/$/, "");
  try {
    return fs.readFileSync(PEER_FILE, "utf8").trim().replace(/\/$/, "");
  } catch {
    return "";
  }
}

function authorized(req) {
  const expected = token();
  if (!expected) return false;
  const header = String(req.headers.authorization || "");
  const got = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  const a = Buffer.from(got);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

function tableNames() {
  return db
    .prepare(
      `SELECT table_name AS name
       FROM information_schema.tables
       WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
       ORDER BY table_name`
    )
    .all()
    .map((row) => row.name)
    .filter((name) => /^[a-z][a-z0-9_]*$/.test(name) && !SKIP.has(name));
}

function primaryKey(table) {
  return db
    .prepare(
      `SELECT kcu.column_name AS name
       FROM information_schema.table_constraints tc
       JOIN information_schema.key_column_usage kcu
         ON tc.constraint_name = kcu.constraint_name
        AND tc.table_schema = kcu.table_schema
        AND tc.table_name = kcu.table_name
       WHERE tc.table_schema = 'public'
         AND tc.constraint_type = 'PRIMARY KEY'
         AND tc.table_name = ?
       ORDER BY kcu.ordinal_position`
    )
    .all(table)
    .map((row) => row.name);
}

function columns(table) {
  return db
    .prepare(
      `SELECT column_name AS name, udt_name AS type
       FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = ?
       ORDER BY ordinal_position`
    )
    .all(table);
}

function isEmpty(value) {
  return value == null || value === "";
}

function quote(name) {
  if (!/^[a-z_][a-z0-9_]*$/i.test(name)) throw new Error("Invalid name");
  return `"${name}"`;
}

export function fileManifest() {
  const rows = db.prepare("SELECT storage_ref, bytes FROM stored_files").all();
  return rows.map((row) => {
    const body = Buffer.isBuffer(row.bytes) ? row.bytes : Buffer.from(row.bytes);
    return { ref: String(row.storage_ref).replace(/\\/g, "/"), sha256: sha256(body), size: body.length };
  });
}

export function manifest() {
  return { files: fileManifest(), tables: tableNames() };
}

export function rowsFor(table) {
  if (!tableNames().includes(table)) throw new Error("Unknown table");
  const cols = columns(table).filter((col) => col.type !== "bytea");
  const names = cols.map((col) => quote(col.name)).join(", ");
  return {
    pk: primaryKey(table),
    rows: db.prepare(`SELECT ${names} FROM ${quote(table)}`).all(),
  };
}

export function mergeRows(table, rows) {
  if (!tableNames().includes(table)) throw new Error("Unknown table");
  const cols = columns(table).filter((col) => col.type !== "bytea");
  const pk = primaryKey(table);
  if (!pk.length || !Array.isArray(rows)) return { inserted: 0, filled: 0 };
  let inserted = 0;
  let filled = 0;
  for (const row of rows) {
    if (!row || typeof row !== "object") continue;
    const where = pk.map((key) => `${quote(key)} = ?`).join(" AND ");
    const pkValues = pk.map((key) => row[key]);
    if (pkValues.some((value) => value == null)) continue;
    const local = db.prepare(`SELECT * FROM ${quote(table)} WHERE ${where}`).get(...pkValues);
    const usable = cols.filter((col) => Object.prototype.hasOwnProperty.call(row, col.name));
    if (!local) {
      if (!usable.length) continue;
      const names = usable.map((col) => quote(col.name)).join(", ");
      const marks = usable.map(() => "?").join(", ");
      try {
        db.prepare(`INSERT INTO ${quote(table)} (${names}) VALUES (${marks})`).run(
          ...usable.map((col) => row[col.name])
        );
        inserted += 1;
      } catch {
        // A row that does not fit this copy is left for the other side to keep.
      }
      continue;
    }
    const gaps = usable.filter((col) => !pk.includes(col.name) && isEmpty(local[col.name]) && !isEmpty(row[col.name]));
    if (!gaps.length) continue;
    const set = gaps.map((col) => `${quote(col.name)} = ?`).join(", ");
    try {
      db.prepare(`UPDATE ${quote(table)} SET ${set} WHERE ${where}`).run(
        ...gaps.map((col) => row[col.name]),
        ...pkValues
      );
      filled += gaps.length;
    } catch {
      // A value this copy cannot store stays as it is.
    }
  }
  return { inserted, filled };
}

function walkFiles(dir) {
  if (!fs.existsSync(dir)) return [];
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkFiles(full));
    else if (entry.isFile()) out.push(full);
  }
  return out;
}

function importDiskFiles() {
  let added = 0;
  for (const full of walkFiles(FILE_ROOT)) {
    const ref = path.relative(FILE_ROOT, full).split(path.sep).join("/");
    if (!ref || ref.includes("..") || ref === "initial-admin.txt" || ref.endsWith("/.env")) continue;
    const present = db.prepare("SELECT 1 AS present FROM stored_files WHERE storage_ref = ?").get(ref);
    if (present) continue;
    saveStoredRef(ref, fs.readFileSync(full));
    added += 1;
  }
  return added;
}

function exportMissingDisk() {
  let written = 0;
  for (const row of fileManifest()) {
    let dest;
    try {
      dest = absolutePath(row.ref);
    } catch {
      continue;
    }
    if (fs.existsSync(dest)) continue;
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, readBytes(row.ref));
    written += 1;
  }
  return written;
}

function importSqliteRows() {
  const sqlitePath = path.join(DATA_DIR, "attest.sqlite");
  if (!fs.existsSync(sqlitePath)) return { inserted: 0, filled: 0 };
  let src;
  try {
    src = new DatabaseSync(sqlitePath, { readOnly: true });
  } catch {
    return { inserted: 0, filled: 0 };
  }
  try {
    const localEnvelopes = db.prepare("SELECT COUNT(*) AS c FROM envelopes").get()?.c || 0;
    const hasEnvelopes = src.prepare("SELECT 1 AS c FROM sqlite_master WHERE type = 'table' AND name = 'envelopes'").get();
    const srcEnvelopes = hasEnvelopes ? src.prepare("SELECT COUNT(*) AS c FROM envelopes").get().c : 0;
    if (srcEnvelopes === 0 && localEnvelopes > 0) return { inserted: 0, filled: 0 };
    let inserted = 0;
    let filled = 0;
    const names = new Set(
      src.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all().map((row) => row.name)
    );
    for (const table of tableNames()) {
      if (!names.has(table)) continue;
      const info = src.prepare(`PRAGMA table_info("${table}")`).all();
      const srcCols = new Set(info.map((col) => col.name));
      const rows = src.prepare(`SELECT * FROM "${table}"`).all().map((row) => {
        const out = {};
        for (const col of columns(table)) {
          if (col.type === "bytea" || !srcCols.has(col.name)) continue;
          let value = row[col.name];
          if (typeof value === "string" && /ref$/.test(col.name)) value = value.replace(/\\/g, "/");
          out[col.name] = value;
        }
        return out;
      });
      const result = mergeRows(table, rows);
      inserted += result.inserted;
      filled += result.filled;
    }
    return { inserted, filled };
  } finally {
    src.close();
  }
}

export function absorbLocalFiles() {
  const disk = importDiskFiles();
  const sqlite = importSqliteRows();
  const exported = exportMissingDisk();
  return { disk, exported, inserted: sqlite.inserted, filled: sqlite.filled };
}

async function readRequest(req, limit = 32 * 1024 * 1024) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new Error("File is too large");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

function sendJson(res, status, body) {
  const payload = JSON.stringify(body);
  res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
  res.end(payload);
}

function listen(server) {
  server.listen(PORT, "127.0.0.1", () => {
    console.log(`File sync on http://127.0.0.1:${PORT}`);
  });
  const timer = setInterval(() => {
    reconcilePeer().catch((err) => console.error("File sync failed:", err.message));
  }, 60 * 1000);
  timer.unref();
  setTimeout(() => {
    reconcilePeer().catch((err) => console.error("File sync failed:", err.message));
  }, 4000).unref();
  return server;
}

async function handle(req, res) {
  try {
    const url = new URL(req.url || "/", "http://127.0.0.1");
    if (req.method === "GET" && url.pathname === "/client") {
      const file = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../scripts/sync-with-peer.mjs");
      res.writeHead(200, { "content-type": "text/javascript", "cache-control": "no-store" });
      res.end(fs.readFileSync(file));
      return;
    }
    if (!authorized(req)) {
      sendJson(res, 401, { error: "Sign in required" });
      return;
    }
    if (req.method === "GET" && url.pathname === "/manifest") {
      sendJson(res, 200, manifest());
      return;
    }
    if (req.method === "GET" && url.pathname === "/file") {
      const ref = String(url.searchParams.get("ref") || "").replace(/\\/g, "/");
      const row = db.prepare("SELECT bytes FROM stored_files WHERE storage_ref = ?").get(ref);
      if (!row) {
        sendJson(res, 404, { error: "Not found" });
        return;
      }
      const body = Buffer.isBuffer(row.bytes) ? row.bytes : Buffer.from(row.bytes);
      res.writeHead(200, { "content-type": "application/octet-stream", "content-length": body.length });
      res.end(body);
      return;
    }
    if (req.method === "PUT" && url.pathname === "/file") {
      const ref = String(url.searchParams.get("ref") || "").replace(/\\/g, "/");
      const present = db.prepare("SELECT 1 AS present FROM stored_files WHERE storage_ref = ?").get(ref);
      const body = await readRequest(req);
      if (!present) saveStoredRef(ref, body);
      sendJson(res, 200, { stored: !present });
      return;
    }
    if (req.method === "GET" && url.pathname === "/rows") {
      sendJson(res, 200, rowsFor(String(url.searchParams.get("table") || "")));
      return;
    }
    if (req.method === "PUT" && url.pathname === "/rows") {
      const table = String(url.searchParams.get("table") || "");
      const payload = JSON.parse((await readRequest(req)).toString("utf8") || "{}");
      sendJson(res, 200, mergeRows(table, payload.rows || []));
      return;
    }
    sendJson(res, 404, { error: "Not found" });
  } catch (err) {
    sendJson(res, 400, { error: err.message || "Sync failed" });
  }
}

async function reconcilePeer() {
  const peer = peerUrl();
  const key = token();
  if (!peer || !key) return { pulled: 0, pushed: 0 };
  const headers = { authorization: `Bearer ${key}` };
  const remote = await fetch(`${peer}/manifest`, { headers }).then((res) => {
    if (!res.ok) throw new Error(`Peer manifest ${res.status}`);
    return res.json();
  });
  const localFiles = new Set(fileManifest().map((file) => file.ref));
  let pulled = 0;
  let pushed = 0;
  for (const file of remote.files || []) {
    const ref = String(file.ref || "").replace(/\\/g, "/");
    if (!ref || localFiles.has(ref)) continue;
    const res = await fetch(`${peer}/file?ref=${encodeURIComponent(ref)}`, { headers });
    if (!res.ok) continue;
    saveStoredRef(ref, Buffer.from(await res.arrayBuffer()));
    localFiles.add(ref);
    pulled += 1;
  }
  const remoteRefs = new Set((remote.files || []).map((file) => String(file.ref || "").replace(/\\/g, "/")));
  for (const file of fileManifest()) {
    if (remoteRefs.has(file.ref)) continue;
    const res = await fetch(`${peer}/file?ref=${encodeURIComponent(file.ref)}`, {
      method: "PUT",
      headers,
      body: readBytes(file.ref),
    });
    if (res.ok) pushed += 1;
  }
  for (const table of remote.tables || []) {
    if (!tableNames().includes(table)) continue;
    const res = await fetch(`${peer}/rows?table=${encodeURIComponent(table)}`, { headers });
    if (!res.ok) continue;
    const body = await res.json();
    mergeRows(table, body.rows || []);
    await fetch(`${peer}/rows?table=${encodeURIComponent(table)}`, {
      method: "PUT",
      headers: { ...headers, "content-type": "application/json" },
      body: JSON.stringify({ rows: rowsFor(table).rows }),
    });
  }
  exportMissingDisk();
  if (pulled || pushed) console.log(`File sync pulled ${pulled}, pushed ${pushed}`);
  return { pulled, pushed };
}

export function startFileSync() {
  return listen(http.createServer((req, res) => handle(req, res)));
}
