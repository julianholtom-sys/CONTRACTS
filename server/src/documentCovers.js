import { PDFDocument } from "pdf-lib";
import { contractReference, ukDate } from "./coverStamp.js";
import { db, newId, now } from "./db.js";
import { fillDocx, isWordFile } from "./docxTemplate.js";
import { brokerLegalName } from "./packLayout.js";
import { readBytes, writeBytes } from "./storage.js";
import { wordFilePdf } from "./wordPreview.js";

export const COVER_DOCUMENTS = ["contract", "pack"];
export const COVER_TYPES = ["three_lower", "three_higher", "four"];
export const COVER_SIDES = ["front", "back"];

function assertKey(document, contractType, side) {
  if (!COVER_DOCUMENTS.includes(document) || !COVER_TYPES.includes(contractType) || !COVER_SIDES.includes(side)) {
    throw new Error("Unknown cover");
  }
}

export function coverRow(entityId, document, contractType, side) {
  const exact =
    db
      .prepare(
        `SELECT * FROM document_covers
         WHERE entity_id = ? AND document = ? AND contract_type = ? AND side = ? AND is_active = 1
         ORDER BY created_at DESC LIMIT 1`
      )
      .get(entityId, document, contractType, side) || null;
  if (exact || side !== "back") return exact;
  // One back cover used on every document, stored once.
  const backs = db
    .prepare("SELECT * FROM document_covers WHERE entity_id = ? AND side = 'back' AND is_active = 1 ORDER BY created_at")
    .all(entityId);
  const names = new Set(backs.map((row) => row.file_name));
  return names.size === 1 ? backs[0] : null;
}

export function coverView(row) {
  if (!row) return null;
  return {
    id: row.id,
    file_name: row.file_name,
    document: row.document,
    contract_type: row.contract_type,
    side: row.side,
  };
}

/** Front and back for every contract type, for the contract and for the pack. */
export function coverMap(entityId) {
  const map = {};
  for (const document of COVER_DOCUMENTS) {
    map[document] = {};
    for (const type of COVER_TYPES) {
      map[document][type] = {
        front: coverView(coverRow(entityId, document, type, "front")),
        back: coverView(coverRow(entityId, document, type, "back")),
      };
    }
  }
  return map;
}

export async function saveDocumentCover(entityId, document, contractType, side, file) {
  assertKey(document, contractType, side);
  if (!file?.buffer || !isWordFile(file.buffer)) throw new Error("Upload the cover as a Word file (.docx)");
  const preview = await wordFilePdf(file.buffer);
  if (!preview) throw new Error("The cover could not be drawn");
  const stamp = `cover-${document}-${contractType}-${side}-${Date.now()}`;
  const docx = writeBytes("uploads", `${stamp}.docx`, file.buffer);
  const pdf = writeBytes("uploads", `${stamp}.pdf`, preview);
  db.prepare(
    "UPDATE document_covers SET is_active = 0 WHERE entity_id = ? AND document = ? AND contract_type = ? AND side = ?"
  ).run(entityId, document, contractType, side);
  const id = newId();
  db.prepare(
    `INSERT INTO document_covers (
      id, entity_id, document, contract_type, side, file_name, docx_ref, preview_ref, is_active, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`
  ).run(
    id,
    entityId,
    document,
    contractType,
    side,
    file.originalname || "Cover.docx",
    docx.storageRef,
    pdf.storageRef,
    now()
  );
  return coverView(coverRow(entityId, document, contractType, side));
}

export function deleteDocumentCover(entityId, document, contractType, side) {
  assertKey(document, contractType, side);
  db.prepare(
    "UPDATE document_covers SET is_active = 0 WHERE entity_id = ? AND document = ? AND contract_type = ? AND side = ?"
  ).run(entityId, document, contractType, side);
}

function brokerValues(entity) {
  const brokerName = brokerLegalName(entity) || entity?.display_name || "";
  return {
    legal_name: brokerName,
    vat_number: entity?.vat_number || "",
    notices_contact: brokerName,
  };
}

/** Merge values for a contract's own front or back cover. */
export function contractCoverValues(envelope, entity, byRole, issuedOn) {
  const reference = contractReference(envelope, "CT");
  return {
    client: { legal_name: byRole.company?.company_name || "" },
    contractor: { legal_name: byRole.supplier?.company_name || "" },
    supplier: { legal_name: byRole.spv?.company_name || "" },
    broker: brokerValues(entity),
    doc: {
      id: reference,
      reference,
      created_date: ukDate(envelope.prepared_on),
      issued_date: issuedOn ? ukDate(issuedOn) : "On send",
    },
  };
}

/** Merge values for a pack's own front or back cover. */
export function packCoverValues(envelope, entity, byRole, generatedOn) {
  const reference = contractReference(envelope, "DD");
  return {
    client: { legal_name: byRole.company?.company_name || "" },
    contractor: { legal_name: byRole.supplier?.company_name || "" },
    supplier: { legal_name: byRole.spv?.company_name || "" },
    broker: brokerValues(entity),
    pack: {
      client_names: byRole.company?.company_name || "",
      reference,
      generated_date: generatedOn,
    },
    doc: { id: reference, reference },
  };
}

/** The cover filled for this contract, as a PDF. Null when this side has no cover of its own. */
export async function filledCoverPdf(entityId, document, contractType, side, values) {
  const row = coverRow(entityId, document, contractType, side);
  if (!row) return null;
  return wordFilePdf(fillDocx(readBytes(row.docx_ref), { values }));
}

export async function appendPdf(out, bytes) {
  if (!bytes) return 0;
  const src = await PDFDocument.load(bytes);
  const pages = await out.copyPages(src, src.getPageIndices());
  pages.forEach((page) => out.addPage(page));
  return pages.length;
}
