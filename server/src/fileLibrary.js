import fs from "node:fs";
import path from "node:path";
import { db } from "./db.js";
import { keepSavedCompliance } from "./compliance.js";
import { mergeRows } from "./fileSync.js";
import { findLibraryDir } from "./libraryPath.js";
import { readBytes, saveStoredRef } from "./storage.js";

export function libraryDir() {
  return findLibraryDir();
}

function libraryPaths() {
  const root = libraryDir();
  return { root, files: path.join(root, "files"), records: path.join(root, "records.json") };
}
const SKIP = new Set([
  "schema_migrations",
  "sessions",
  "party_access_tokens",
  "webhook_endpoints",
  "webhook_deliveries",
  "outbound_emails",
  "events",
  "stored_files",
]);
const SECRET = {
  users: ["password_hash"],
  entities: ["smtp_pass"],
  compliance_company: ["smtp_pass"],
};
let importing = false;

function tables() {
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

function quote(name) {
  if (!/^[a-z_][a-z0-9_]*$/i.test(name)) throw new Error("Invalid name");
  return `"${name}"`;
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

export function readLibraryRows(table) {
  const { records } = libraryPaths();
  if (!fs.existsSync(records)) return [];
  try {
    const payload = JSON.parse(fs.readFileSync(records, "utf8"));
    const rows = payload.tables?.[table];
    return Array.isArray(rows) ? rows : [];
  } catch {
    return [];
  }
}

function blank(value) {
  return value == null || value === "";
}

function keepFilled(existing, next) {
  const out = { ...next };
  if (!existing) return out;
  for (const [key, value] of Object.entries(existing)) {
    if (blank(out[key]) && !blank(value)) out[key] = value;
  }
  return out;
}

export function importLibrary({ files: loadFiles = true } = {}) {
  if (importing) return { files: 0, inserted: 0, filled: 0 };
  importing = true;
  const { files: fileRoot, records } = libraryPaths();
  let files = 0;
  let inserted = 0;
  let filled = 0;
  try {
  if (fs.existsSync(records)) {
    const saved = JSON.parse(fs.readFileSync(records, "utf8"));
    for (let pass = 0; pass < 2; pass += 1) {
      for (const [table, rows] of Object.entries(saved.tables || {})) {
        if (!Array.isArray(rows)) continue;
        try {
          const result = mergeRows(table, rows);
          inserted += result.inserted;
          filled += result.filled;
        } catch {
          // A table this copy does not have is left in the library for the copies that do.
        }
      }
    }
  }
  if (loadFiles) {
    for (const full of walk(fileRoot)) {
      const ref = path.relative(fileRoot, full).split(path.sep).join("/");
      if (!ref || ref.includes("..")) continue;
      try {
        const present = db.prepare("SELECT 1 AS present FROM stored_files WHERE storage_ref = ?").get(ref);
        if (present) continue;
        saveStoredRef(ref, fs.readFileSync(full));
        files += 1;
      } catch {
        // One file that cannot be stored does not drop the contracts already read.
      }
    }
  }
  if (files || inserted || filled) {
    console.log(`Library brought in ${files} files, ${inserted} records, ${filled} empty fields`);
  }
  return { files, inserted, filled };
  } finally {
    importing = false;
  }
}

export function exportRecords() {
  if (importing) return { changed: false };
  const { root, records } = libraryPaths();
  const exported = {};
  for (const table of tables()) {
    const cols = columns(table).filter((col) => col.type !== "bytea");
    const hidden = new Set(SECRET[table] || []);
    const names = cols.map((col) => quote(col.name)).join(", ");
    const prior = new Map(
      readLibraryRows(table)
        .filter((row) => row && row.id != null)
        .map((row) => [String(row.id), row])
    );
    exported[table] = db.prepare(`SELECT ${names} FROM ${quote(table)}`).all().map((row) => {
      const copy = { ...row };
      for (const key of hidden) delete copy[key];
      const saved = prior.get(String(copy.id));
      const kept = keepFilled(saved, copy);
      return table === "compliance_company" ? keepSavedCompliance(saved, kept) : kept;
    });
  }
  const payload = JSON.stringify({ tables: exported }, null, 2);
  const current = fs.existsSync(records) ? fs.readFileSync(records, "utf8") : "";
  if (current === payload) return { changed: false };
  fs.mkdirSync(root, { recursive: true });
  fs.writeFileSync(records, payload);
  return { changed: true };
}

export function exportLibrary() {
  const { files: fileRoot } = libraryPaths();
  fs.mkdirSync(fileRoot, { recursive: true });
  let files = 0;
  const rows = db.prepare("SELECT storage_ref FROM stored_files").all();
  for (const row of rows) {
    const ref = String(row.storage_ref || "").replace(/\\/g, "/");
    if (!ref || ref.includes("..") || ref === "initial-admin.txt") continue;
    const dest = path.join(fileRoot, ...ref.split("/"));
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, readBytes(ref));
    files += 1;
  }
  exportRecords();
  console.log(`Library wrote ${files} files`);
  return { files };
}
