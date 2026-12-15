// Pulls files and records this copy is missing, and sends the ones the peer is missing.
// Usage: node scripts/sync-with-peer.mjs --peer https://host --token TOKEN --data server/data [--loop]
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

const args = process.argv.slice(2);
function arg(name) {
  const index = args.indexOf(name);
  return index === -1 ? "" : args[index + 1] || "";
}
const peer = arg("--peer").replace(/\/$/, "");
const token = arg("--token");
const dataDir = arg("--data");
const loop = args.includes("--loop");
if (!peer || !token || !dataDir) {
  console.error("Need --peer, --token and --data");
  process.exit(1);
}

const headers = { authorization: `Bearer ${token}`, "bypass-tunnel-reminder": "true" };
const filesDir = path.join(dataDir, "files");
const sqlitePath = path.join(dataDir, "attest.sqlite");
const SKIP = new Set(["schema_migrations", "sessions", "webhook_endpoints", "webhook_deliveries", "stored_files"]);

function sha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

function walk(dir) {
  if (!fs.existsSync(dir)) return [];
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full));
    else if (entry.isFile()) out.push(full);
  }
  return out;
}

function localFiles() {
  const out = [];
  for (const full of walk(filesDir)) {
    const ref = path.relative(filesDir, full).split(path.sep).join("/");
    if (!ref || ref.includes("..") || ref === "initial-admin.txt") continue;
    const body = fs.readFileSync(full);
    out.push({ ref, sha256: sha256(body), size: body.length, full });
  }
  return out;
}

function quote(name) {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) throw new Error("Invalid name");
  return `"${name}"`;
}

function openDb() {
  return new DatabaseSync(sqlitePath);
}

function tableNames(db) {
  return db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
    .all()
    .map((row) => row.name)
    .filter((name) => !SKIP.has(name));
}

function primaryKey(db, table) {
  return db
    .prepare(`PRAGMA table_info(${quote(table)})`)
    .all()
    .filter((col) => col.pk)
    .sort((a, b) => a.pk - b.pk)
    .map((col) => col.name);
}

function isEmpty(value) {
  return value == null || value === "";
}

function mergeLocal(db, table, rows) {
  const cols = new Set(db.prepare(`PRAGMA table_info(${quote(table)})`).all().map((col) => col.name));
  const pk = primaryKey(db, table);
  if (!pk.length) return { inserted: 0, filled: 0 };
  let inserted = 0;
  let filled = 0;
  for (const row of rows || []) {
    const usable = Object.keys(row).filter((key) => cols.has(key));
    const pkValues = pk.map((key) => row[key]);
    if (pkValues.some((value) => value == null)) continue;
    const where = pk.map((key) => `${quote(key)} = ?`).join(" AND ");
    const local = db.prepare(`SELECT * FROM ${quote(table)} WHERE ${where}`).get(...pkValues);
    if (!local) {
      const names = usable.map((key) => quote(key)).join(", ");
      const marks = usable.map(() => "?").join(", ");
      try {
        db.prepare(`INSERT INTO ${quote(table)} (${names}) VALUES (${marks})`).run(...usable.map((key) => row[key]));
        inserted += 1;
      } catch {
        // Leave a row this copy cannot store.
      }
      continue;
    }
    const gaps = usable.filter((key) => !pk.includes(key) && isEmpty(local[key]) && !isEmpty(row[key]));
    if (!gaps.length) continue;
    db.prepare(`UPDATE ${quote(table)} SET ${gaps.map((key) => `${quote(key)} = ?`).join(", ")} WHERE ${where}`).run(
      ...gaps.map((key) => row[key]),
      ...pkValues
    );
    filled += gaps.length;
  }
  return { inserted, filled };
}

async function once() {
  const remote = await fetch(`${peer}/manifest`, { headers }).then((res) => {
    if (!res.ok) throw new Error(`manifest ${res.status}`);
    return res.json();
  });
  const mine = localFiles();
  const mineRefs = new Set(mine.map((file) => file.ref));
  let pulled = 0;
  let pushed = 0;
  let inserted = 0;
  let filled = 0;
  for (const file of remote.files || []) {
    const ref = String(file.ref || "").replace(/\\/g, "/");
    if (!ref || mineRefs.has(ref)) continue;
    const res = await fetch(`${peer}/file?ref=${encodeURIComponent(ref)}`, { headers });
    if (!res.ok) continue;
    const dest = path.join(filesDir, ...ref.split("/"));
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, Buffer.from(await res.arrayBuffer()));
    mineRefs.add(ref);
    pulled += 1;
  }
  const remoteRefs = new Set((remote.files || []).map((file) => String(file.ref || "").replace(/\\/g, "/")));
  for (const file of mine) {
    if (remoteRefs.has(file.ref)) continue;
    const res = await fetch(`${peer}/file?ref=${encodeURIComponent(file.ref)}`, {
      method: "PUT",
      headers,
      body: fs.readFileSync(file.full),
    });
    if (res.ok) pushed += 1;
  }
  const db = openDb();
  try {
    const localTables = new Set(tableNames(db));
    for (const table of remote.tables || []) {
      if (!localTables.has(table) || SKIP.has(table)) continue;
      const got = await fetch(`${peer}/rows?table=${encodeURIComponent(table)}`, { headers });
      if (!got.ok) continue;
      const body = await got.json();
      const merged = mergeLocal(db, table, body.rows || []);
      inserted += merged.inserted;
      filled += merged.filled;
      const rows = db.prepare(`SELECT * FROM ${quote(table)}`).all();
      await fetch(`${peer}/rows?table=${encodeURIComponent(table)}`, {
        method: "PUT",
        headers: { ...headers, "content-type": "application/json" },
        body: JSON.stringify({ rows }),
      });
    }
  } finally {
    db.close();
  }
  console.log(`pulled ${pulled} pushed ${pushed} inserted ${inserted} filled ${filled}`);
}

if (loop) {
  const run = () => once().catch((err) => console.error(err.message));
  await run();
  setInterval(run, 60 * 1000);
} else {
  await once();
}
