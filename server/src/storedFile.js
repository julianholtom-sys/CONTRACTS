import { createHash } from "node:crypto";

// The only way a stored file gets its mime type, size and hash. Callers pass
// the bytes and a file name. A mime type supplied by a client is never accepted.
const MIME_BY_EXTENSION = {
  pdf: "application/pdf",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  svg: "image/svg+xml",
  txt: "text/plain",
};

function asBuffer(bytes) {
  if (Buffer.isBuffer(bytes)) return bytes;
  if (bytes instanceof Uint8Array) return Buffer.from(bytes);
  throw new Error("Missing file");
}

function extensionOf(fileName) {
  const base = String(fileName || "").replace(/\\/g, "/").split("/").pop() || "";
  const dot = base.lastIndexOf(".");
  if (dot <= 0 || dot === base.length - 1) return "";
  return base.slice(dot + 1).toLowerCase();
}

function mimeFromMagic(body) {
  if (body.length >= 4 && body.subarray(0, 4).toString("hex") === "25504446") return "application/pdf";
  if (body.length >= 8 && body.subarray(0, 8).toString("hex") === "89504e470d0a1a0a") return "image/png";
  if (body.length >= 3 && body.subarray(0, 3).toString("hex") === "ffd8ff") return "image/jpeg";
  if (body.length >= 6) {
    const gif = body.subarray(0, 6).toString("ascii");
    if (gif === "GIF87a" || gif === "GIF89a") return "image/gif";
  }
  if (
    body.length >= 12 &&
    body.subarray(0, 4).toString("ascii") === "RIFF" &&
    body.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return "image/webp";
  }
  if (body.length >= 4 && body.subarray(0, 4).toString("hex") === "504b0304") return "application/zip";
  if (body.length >= 8 && body.subarray(0, 8).toString("hex") === "d0cf11e0a1b11ae1") return "application/msword";
  const head = body.subarray(0, Math.min(body.length, 1024));
  const text = head.toString("utf8").toLowerCase();
  if (text.includes("<!doctype html") || text.includes("<html")) return "text/html";
  if (text.includes("<script")) return "application/javascript";
  if (head.includes(Buffer.from("<svg")) || head.includes(Buffer.from("<SVG"))) return "image/svg+xml";
  return "";
}

const COMPATIBLE_MAGIC = {
  "application/pdf": ["application/pdf"],
  "image/png": ["image/png"],
  "image/jpeg": ["image/jpeg"],
  "image/gif": ["image/gif"],
  "image/webp": ["image/webp"],
  "image/svg+xml": ["image/svg+xml"],
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": ["application/zip"],
  "application/msword": ["application/msword"],
};

export function storedFileConflict(bytes, fileName = "") {
  const body = asBuffer(bytes);
  const expected = MIME_BY_EXTENSION[extensionOf(fileName)] || "";
  if (!expected) return false;
  const detected = mimeFromMagic(body);
  if (expected === "text/plain") return detected === "text/html" || detected === "application/javascript";
  return !(COMPATIBLE_MAGIC[expected] || [expected]).includes(detected);
}

export function describeStoredFile(bytes, fileName = "") {
  const body = asBuffer(bytes);
  const mimeType = MIME_BY_EXTENSION[extensionOf(fileName)] || mimeFromMagic(body) || "application/octet-stream";
  return {
    bytes: body,
    mimeType,
    byteSize: body.length,
    sha256: createHash("sha256").update(body).digest("hex"),
  };
}
