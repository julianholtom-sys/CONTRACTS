import { db, now } from "./db.js";
import { describeStoredFile, storedFileConflict } from "./storedFile.js";

const KINDS = new Set([
  "snapshots",
  "baked",
  "completed",
  "certificates",
  "evidence",
  "signatures",
  "assets",
  "uploads",
  "diligence",
  "registry",
]);

function asBuffer(bytes) {
  if (!bytes) return null;
  return Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes);
}

function storageRefOf(storageRef) {
  return String(storageRef || "").replace(/\\/g, "/").replace(/^local:\/\//, "").replace(/^\/+/, "");
}

export function writeBytes(kind, fileName, bytes) {
  if (!KINDS.has(kind)) throw new Error(`Unknown storage kind: ${kind}`);
  const safe = String(fileName || "").replace(/[^\w.\-]+/g, "_");
  const storageRef = `${kind}/${safe}`;
  const stored = describeStoredFile(asBuffer(bytes), safe);
  if (storedFileConflict(stored.bytes, safe)) throw new Error("The file contents do not match its extension");
  db.prepare(
    `INSERT INTO stored_files (storage_ref, bytes, created_at, mime_type, byte_size, sha256)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT (storage_ref) DO UPDATE SET
       bytes = excluded.bytes,
       created_at = excluded.created_at,
       mime_type = excluded.mime_type,
       byte_size = excluded.byte_size,
       sha256 = excluded.sha256`
  ).run(storageRef, stored.bytes, now(), stored.mimeType, stored.byteSize, stored.sha256);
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
  const ref = storageRefOf(storageRef);
  if (!ref || ref.includes("..")) throw new Error("Invalid storage ref");
  const stored = describeStoredFile(asBuffer(bytes), ref);
  if (storedFileConflict(stored.bytes, ref)) throw new Error("The file contents do not match its extension");
  const existing = db.prepare("SELECT 1 AS present FROM stored_files WHERE storage_ref = ?").get(ref);
  if (!existing) {
    db.prepare(
      `INSERT INTO stored_files (storage_ref, bytes, created_at, mime_type, byte_size, sha256)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT (storage_ref) DO NOTHING`
    ).run(ref, stored.bytes, now(), stored.mimeType, stored.byteSize, stored.sha256);
  }
  return ref;
}

export function readBytes(storageRef) {
  const ref = storageRefOf(storageRef);
  const row = db.prepare("SELECT bytes FROM stored_files WHERE storage_ref = ?").get(ref);
  const stored = asBuffer(row?.bytes);
  if (!stored) throw new Error("Missing file");
  return stored;
}

export function exists(storageRef) {
  const ref = storageRefOf(storageRef);
  return Boolean(db.prepare("SELECT 1 AS present FROM stored_files WHERE storage_ref = ?").get(ref));
}

export function removeBytes(storageRef) {
  if (!storageRef) return;
  const ref = storageRefOf(storageRef);
  if (!ref || ref.includes("..")) return;
  db.prepare("DELETE FROM stored_files WHERE storage_ref = ?").run(ref);
}
