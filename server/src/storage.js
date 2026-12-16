import fs from "node:fs";
import path from "node:path";
import { DATA_DIR, db, now } from "./db.js";
import { findLibraryDir } from "./libraryPath.js";
import { describeStoredFile } from "./storedFile.js";

const ROOT = path.join(DATA_DIR, "files");

function libraryFilesDir() {
  return path.join(findLibraryDir(), "files");
}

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

function mirrorLibrary(storageRef, body, replace) {
  const ref = String(storageRef || "").replace(/\\/g, "/").replace(/^\/+/, "");
  if (!ref || ref.includes("..")) return;
  try {
    const root = libraryFilesDir();
    const dest = path.resolve(root, ...ref.split("/"));
    if (!dest.startsWith(root)) return;
    if (!replace && fs.existsSync(dest)) return;
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, body);
  } catch {
    // The database copy is the one the app reads. The library copy is what GitHub keeps.
  }
}

export function writeBytes(kind, fileName, bytes) {
  const dir = DIRS[kind];
  if (!dir) throw new Error(`Unknown storage kind: ${kind}`);
  const safe = fileName.replace(/[^\w.\-]+/g, "_");
  const storageRef = `${kind}/${safe}`;
  const stored = describeStoredFile(asBuffer(bytes), safe);
  const body = stored.bytes;
  db.prepare(
    `INSERT INTO stored_files (storage_ref, bytes, created_at, mime_type, byte_size, sha256)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT (storage_ref) DO UPDATE SET
       bytes = excluded.bytes,
       created_at = excluded.created_at,
       mime_type = excluded.mime_type,
       byte_size = excluded.byte_size,
       sha256 = excluded.sha256`
  ).run(storageRef, body, now(), stored.mimeType, stored.byteSize, stored.sha256);
  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, safe), body);
  } catch {
    // A local disk copy is convenient. The database copy is the one that is kept.
  }
  mirrorLibrary(storageRef, body, true);
  return {
    storageRef,
    sha256: stored.sha256,
    sizeBytes: stored.byteSize,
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
  const stored = describeStoredFile(asBuffer(bytes), ref);
  const body = stored.bytes;
  const existing = db.prepare("SELECT 1 AS present FROM stored_files WHERE storage_ref = ?").get(ref);
  if (!existing) {
    db.prepare(
      `INSERT INTO stored_files (storage_ref, bytes, created_at, mime_type, byte_size, sha256)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT (storage_ref) DO NOTHING`
    ).run(ref, body, now(), stored.mimeType, stored.byteSize, stored.sha256);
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
  if (!existing) mirrorLibrary(ref, body, false);
  return ref;
}

export function readBytes(storageRef) {
  const ref = String(storageRef || "").replace(/\\/g, "/").replace(/^local:\/\//, "").replace(/^\/+/, "");
  const row = db.prepare("SELECT bytes FROM stored_files WHERE storage_ref = ?").get(ref);
  const stored = asBuffer(row?.bytes);
  if (stored) return stored;
  try {
    return fs.readFileSync(absolutePath(ref));
  } catch {
    const root = libraryFilesDir();
    const bundled = path.resolve(root, ...ref.split("/"));
    if (!bundled.startsWith(root)) throw new Error("Invalid storage ref");
    return fs.readFileSync(bundled);
  }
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
  try {
    const ref = String(storageRef).replace(/\\/g, "/");
    const root = libraryFilesDir();
    const dest = path.resolve(root, ...ref.split("/"));
    if (dest.startsWith(root)) fs.unlinkSync(dest);
  } catch {
    // The library copy may already be gone.
  }
}
