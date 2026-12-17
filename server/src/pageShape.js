import { PDFDocument } from "pdf-lib";

function asBuffer(bytes) {
  if (!bytes) return null;
  return Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes);
}

function imageShape(body) {
  if (body.length >= 24 && body.subarray(0, 8).toString("hex") === "89504e470d0a1a0a") {
    return { width: body.readUInt32BE(16), height: body.readUInt32BE(20) };
  }
  const gif = body.length >= 10 ? body.subarray(0, 6).toString("ascii") : "";
  if (gif === "GIF87a" || gif === "GIF89a") {
    return { width: body.readUInt16LE(6), height: body.readUInt16LE(8) };
  }
  if (body.length > 4 && body[0] === 0xff && body[1] === 0xd8) {
    let offset = 2;
    const end = Math.min(body.length, 512 * 1024);
    while (offset + 9 < end) {
      if (body[offset] !== 0xff) break;
      const marker = body[offset + 1];
      if (marker === 0xd8 || marker === 0xd9) {
        offset += 2;
        continue;
      }
      const size = body.readUInt16BE(offset + 2);
      if (size < 2) break;
      const startOfFrame =
        (marker >= 0xc0 && marker <= 0xc3) ||
        (marker >= 0xc5 && marker <= 0xc7) ||
        (marker >= 0xc9 && marker <= 0xcb) ||
        (marker >= 0xcd && marker <= 0xcf);
      if (startOfFrame) {
        return { width: body.readUInt16BE(offset + 7), height: body.readUInt16BE(offset + 5) };
      }
      offset += 2 + size;
    }
  }
  return null;
}

/** Width and height of the first page, or of the image, in its own orientation. */
export async function pageShape(bytes, fileName = "") {
  const body = asBuffer(bytes);
  if (!body?.length) return null;
  const name = String(fileName || "").toLowerCase();
  if (body.subarray(0, 5).toString("ascii") === "%PDF-" || name.endsWith(".pdf")) {
    const doc = await PDFDocument.load(body, { ignoreEncryption: true });
    if (!doc.getPageCount()) return null;
    const page = doc.getPage(0);
    const size = page.getSize();
    const angle = ((page.getRotation().angle % 360) + 360) % 360;
    const turned = angle === 90 || angle === 270;
    const width = turned ? size.height : size.width;
    const height = turned ? size.width : size.height;
    if (!width || !height) return null;
    return { width: Math.round(width * 100) / 100, height: Math.round(height * 100) / 100 };
  }
  return imageShape(body);
}
