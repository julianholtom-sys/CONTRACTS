import fs from "node:fs";
import path from "node:path";
import { DATA_DIR, db, now, sha256 } from "./db.js";

const ROOT = path.join(DATA_DIR, "files");

const DIRS = {
  snapshots: path.join(ROOT, "snapshots"),
  baked: path.join(ROOT, "baked"),
  completed: path.join(ROOT, "completed"),
  certificates: path.join(ROOT, "certificates"),
  evidence: path.join(ROOT, "evidence"),
  signatures: path.join(ROOT, "signatures"),
  assets: path.join(ROOT, "assets"),
  uploads: path.join(ROOT, "uploads"),
  diligence: path.join(ROOT, "diligence"),
  registry: path.join(ROOT, "registry"),
};

for (const dir of Object.values(DIRS)) {
  try {
    fs.mkdirSync(dir, { recursive: true });
  } catch {
    // The published filesystem is read-only. File bytes are stored in the database.
  }
}

export function absolutePath(storageRef) {
  const full = path.resolve(ROOT, storageRef);
  if (!full.startsWith(ROOT)) {
    throw new Error("Invalid storage ref");
  }
  return full;
}

function asBuffer(bytes) {
  if (!bytes) return null;
  return Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes);
}

export function writeBytes(kind, fileName, bytes) {
  const dir = DIRS[kind];
  if (!dir) throw new Error(`Unknown storage kind: ${kind}`);
  const safe = fileName.replace(/[^\w.\-]+/g, "_");
  const storageRef = `${kind}/${safe}`;
  const body = asBuffer(bytes);
  db.prepare(
    `INSERT INTO stored_files (storage_ref, bytes, created_at)
     VALUES (?, ?, ?)
     ON CONFLICT (storage_ref) DO UPDATE SET bytes = excluded.bytes, created_at = excluded.created_at`
  ).run(storageRef, body, now());
  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, safe), body);
  } catch {
    // A local disk copy is convenient. The database copy is the one that is kept.
  }
  return {
    storageRef,
    sha256: sha256(body),
    sizeBytes: body.length,
  };
}

export function writeBase64Png(kind, fileName, dataUrl) {
  const base64 = String(dataUrl).replace(/^data:image\/\w+;base64,/, "");
  const bytes = Buffer.from(base64, "base64");
  return writeBytes(kind, fileName, bytes);
}

export function saveStoredRef(storageRef, bytes) {
  const ref = String(storageRef || "").replace(/\\/g, "/").replace(/^\/+/, "");
  if (!ref || ref.includes("..")) throw new Error("Invalid storage ref");
  const body = asBuffer(bytes);
  if (!body) throw new Error("Missing file");
  const existing = db.prepare("SELECT 1 AS present FROM stored_files WHERE storage_ref = ?").get(ref);
  if (!existing) {
    db.prepare(
      `INSERT INTO stored_files (storage_ref, bytes, created_at)
       VALUES (?, ?, ?)
       ON CONFLICT (storage_ref) DO NOTHING`
    ).run(ref, body, now());
  }
  try {
    const dest = absolutePath(ref);
    if (!fs.existsSync(dest)) {
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, body);
    }
  } catch {
    // The database copy is the one that is kept.
  }
  return ref;
}

export function readBytes(storageRef) {
  const row = db.prepare("SELECT bytes FROM stored_files WHERE storage_ref = ?").get(storageRef);
  const stored = asBuffer(row?.bytes);
  if (stored) return stored;
  return fs.readFileSync(absolutePath(storageRef));
}

export function exists(storageRef) {
  const row = db.prepare("SELECT 1 AS present FROM stored_files WHERE storage_ref = ?").get(storageRef);
  if (row) return true;
  try {
    return fs.existsSync(absolutePath(storageRef));
  } catch {
    return false;
  }
}

export function removeBytes(storageRef) {
  if (!storageRef) return;
  db.prepare("DELETE FROM stored_files WHERE storage_ref = ?").run(storageRef);
  try {
    fs.unlinkSync(absolutePath(storageRef));
  } catch {
    // Already gone, or the host has no disk copy.
  }
}
