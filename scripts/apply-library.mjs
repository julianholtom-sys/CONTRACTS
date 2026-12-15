// Copies server/library into a local data folder: files the folder is missing, and records whose
// primary key is missing. Filled-in values already stored are left as they are.
// Usage: node scripts/apply-library.mjs --library server/library --data server/data
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

const args = process.argv.slice(2);
function arg(name) {
  const index = args.indexOf(name);
  return index === -1 ? "" : args[index + 1] || "";
}
const library = arg("--library");
const dataDir = arg("--data");
if (!library || !dataDir) {
  console.error("Need --library and --data");
  process.exit(1);
}

const records = JSON.parse(fs.readFileSync(path.join(library, "records.json"), "utf8"));
const filesRoot = path.join(library, "files");
const destRoot = path.join(dataDir, "files");
const sqlitePath = path.join(dataDir, "attest.sqlite");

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

function quote(name) {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) throw new Error("Invalid name");
  return `"${name}"`;
}

let files = 0;
for (const full of walk(filesRoot)) {
  const ref = path.relative(filesRoot, full).split(path.sep).join("/");
  if (!ref || ref.includes("..")) continue;
  const dest = path.join(destRoot, ...ref.split("/"));
  if (fs.existsSync(dest)) continue;
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(full, dest);
  files += 1;
}

const db = new DatabaseSync(sqlitePath);
let inserted = 0;
try {
  const names = new Set(
    db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all().map((row) => row.name)
  );
  for (let pass = 0; pass < 2; pass += 1) for (const [table, rows] of Object.entries(records.tables || {})) {
    if (!names.has(table) || !Array.isArray(rows)) continue;
    const cols = new Set(db.prepare(`PRAGMA table_info(${quote(table)})`).all().map((col) => col.name));
    const pk = db
      .prepare(`PRAGMA table_info(${quote(table)})`)
      .all()
      .filter((col) => col.pk)
      .sort((a, b) => a.pk - b.pk)
      .map((col) => col.name);
    if (!pk.length) continue;
    for (const row of rows) {
      const usable = Object.keys(row).filter((key) => cols.has(key) && row[key] != null);
      const pkValues = pk.map((key) => row[key]);
      if (pkValues.some((value) => value == null)) continue;
      const where = pk.map((key) => `${quote(key)} = ?`).join(" AND ");
      const local = db.prepare(`SELECT 1 AS present FROM ${quote(table)} WHERE ${where}`).get(...pkValues);
      if (local) continue;
      const keys = usable;
      try {
        db.prepare(`INSERT INTO ${quote(table)} (${keys.map(quote).join(", ")}) VALUES (${keys.map(() => "?").join(", ")})`).run(
          ...keys.map((key) => row[key])
        );
        inserted += 1;
      } catch {
        // Leave a row this database cannot store.
      }
    }
  }
} finally {
  db.close();
}
console.log(`library files ${files} records ${inserted}`);
