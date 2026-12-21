import { db, newId, now } from "./db.js";
import { contractTypeLabel } from "./contractTemplates.js";
import { FOUR_WAY_UPLOADS, INSURANCE_POLICIES, PARTY_LABELS, PARTY_UPLOADS, SIGNING_UPLOADS } from "./parties.js";
import { dropSignatureIfSignerChanged, signatureView } from "./savedSignatures.js";
import { downloadFiling, fetchCompanyRecord, filingLabel, normaliseCompanyNumber } from "./companiesHouse.js";
import { screenNames } from "./sanctions.js";
import { readBytes, removeBytes, writeBytes } from "./storage.js";
import { fileFinding, insuranceStatement, mergeInsuranceReadings, readInsurancePdf } from "./insuranceReading.js";

function localDay(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function roleLabel(role) {
  return role === "authorised_signatory" ? "Authorised signatory" : "Director";
}

const KIND_FOR_ROLE = { supplier: "contractor", spv: "supplier" };
const ROLE_FOR_KIND = { contractor: "supplier", supplier: "spv" };

function partyRow(id) {
  return db.prepare("SELECT * FROM directory_parties WHERE id = ?").get(id);
}

function registryRow(partyId) {
  return db.prepare("SELECT * FROM party_registry WHERE party_id = ?").get(partyId) || null;
}

function filesFor(partyId) {
  return db
    .prepare("SELECT * FROM party_files WHERE party_id = ? ORDER BY created_at ASC")
    .all(partyId);
}

function storedReading(file) {
  if (!file?.reading_json) return null;
  try {
    return JSON.parse(file.reading_json);
  } catch {
    return null;
  }
}

function publicFile(file) {
  if (!file) return null;
  const reading = storedReading(file);
  return {
    id: file.id,
    source: file.source,
    requirement_key: file.requirement_key,
    label: file.label,
    original_name: file.original_name,
    mime: file.mime,
    created_at: file.created_at,
    finding: reading ? fileFinding(reading) : "",
  };
}

export function serializeRecord(row) {
  if (!row) return null;
  const registry = registryRow(row.id);
  const files = filesFor(row.id);
  const uploadView = ([key, label]) => {
    const group = files.filter((item) => item.source === "upload" && item.requirement_key === key);
    if (key === "insurance_certificates") {
      const statement = insuranceStatement(group.map(storedReading));
      return {
        key,
        label,
        many: true,
        files: group.map(publicFile),
        statement: statement.line,
        complete: statement.complete,
        file: null,
      };
    }
    return { key, label, file: publicFile(group.at(-1)) };
  };
  const uploadViews = (PARTY_UPLOADS[row.kind] || []).map(uploadView);
  const fourWayViews = (FOUR_WAY_UPLOADS[row.kind] || []).map(uploadView);
  let sanctions = null;
  if (registry?.sanctions_json) {
    try {
      sanctions = JSON.parse(registry.sanctions_json);
    } catch {
      sanctions = null;
    }
  }
  return {
    id: row.id,
    kind: row.kind,
    company_name: row.company_name,
    normal_name: row.normal_name || "",
    company_number: row.company_number || "",
    registered_office: row.registered_office || "",
    signer_name: row.signer_name,
    signer_role: row.signer_role,
    signer_role_label: roleLabel(row.signer_role),
    signer_email: row.signer_email,
    is_sample: Boolean(row.is_sample),
    paye_reference: row.paye_reference || "",
    insurance: insuranceFor(row),
    registry: registry
      ? {
          legal_name: registry.legal_name || "",
          status: registry.status || "",
          incorporated_on: registry.incorporated_on || "",
          registered_office: registry.registered_office || "",
          previous_names: (parseJson(registry.profile_json, {}) || {}).previousNames || [],
          officers: (parseJson(registry.officers_json, []) || []).map((officer) => ({
            name: officer.name,
            role: officer.role,
            status: officer.status,
          })),
          pscs: (parseJson(registry.psc_json, []) || []).map((person) => ({
            name: person.name,
            ceasedOn: person.ceasedOn || "",
            natureOfControl: person.natureOfControl || "",
          })),
          company_type: registry.company_type || "",
          fetched_at: registry.fetched_at || null,
          error: registry.error || "",
          officerCount: safeCount(registry.officers_json),
          pscCount: safeCount(registry.psc_json),
          sanctions: sanctions
            ? {
                listedOn: sanctions.listedOn || "",
                searchedAt: sanctions.searchedAt || "",
                hitCount: sanctions.hitCount || 0,
                hits: sanctions.hits || [],
              }
            : null,
        }
      : null,
    companiesHouseFiles: files.filter((file) => file.source === "companies_house").map(publicFile),
    uploads: uploadViews,
    uploadsComplete:
      row.kind === "client"
        ? clientContracts(row).some((contract) => contract.documents.every((item) => item.file))
        : uploadViews.every((item) => item.key === "payroll_chain" || (item.many ? item.complete : item.file)),
    missingUploads: missingUploadLabels(row, uploadViews, (SIGNING_UPLOADS[row.kind] || []).map(uploadView)),
    fourWayUploads: fourWayViews.some((item) => item.file) || onFourWay(row) ? fourWayViews : [],
    signingUploads: (SIGNING_UPLOADS[row.kind] || []).map(uploadView),
    signature: signatureView(row),
    entity_id: row.entity_id || null,
    broker_name: brokerName(row.entity_id),
    contracts: row.kind === "client" ? clientContracts(row) : [],
  };
}

const CLIENT_DOCUMENTS = [
  ["incorporation_cert", "Certificate of incorporation"],
  ["vat_certificate", "VAT certificate"],
  ["director_id", "Proof of Director ID (passport or driving license)"],
];

const SHORT_UPLOAD_LABELS = {
  vat: "VAT certificate",
  insurance_certificates: "Insurance",
  bank: "Bank statement",
  payslip: "Payslip",
  payroll_chain: "Payroll chain map",
  director_id: "Director ID",
  paye_letter: "PAYE letter",
};

function missingUploadLabels(row, uploadViews, signingViews) {
  if (row.kind === "client") return [];
  const missing = [];
  for (const item of [...uploadViews, ...signingViews]) {
    if (item.key === "payroll_chain") continue;
    const present = item.many ? item.complete : item.file;
    if (!present) missing.push(SHORT_UPLOAD_LABELS[item.key] || item.label);
  }
  return missing;
}

function clientNextStep(party) {
  if (party.contract_status === "completed") return "Completed";
  if (party.contract_status === "in_progress") {
    return party.status === "completed" ? "Waiting to finish" : "Waiting for the client to sign";
  }
  if (!party.dd_compiled_at) return "Due diligence pack still open";
  if (!party.dd_validated_at) return "Waiting for the broker to sign the pack";
  if (party.contract_status === "ready") return "Ready to send";
  return "Still being prepared";
}

function clientParties(row) {
  return db
    .prepare(
      `SELECT p.*, e.title, e.status AS contract_status, e.created_at AS contract_created,
              e.entity_id, e.contract_type, e.dd_compiled_at, e.dd_validated_at
       FROM envelope_parties p
       JOIN template_roles r ON r.id = p.role_id
       JOIN envelopes e ON e.id = p.envelope_id
       WHERE r.role_key = 'company'
         AND (p.directory_party_id = ? OR (p.directory_party_id IS NULL AND lower(p.company_name) = lower(?)))
       ORDER BY e.created_at DESC`
    )
    .all(row.id, row.company_name);
}

function clientFields(partyId, envelopeId) {
  const placed = db
    .prepare(
      `SELECT ef.label, ef.field_type, fv.value
       FROM field_values fv
       JOIN envelope_fields ef ON ef.id = fv.field_id AND ef.envelope_id = fv.envelope_id
       WHERE fv.party_id = ? AND fv.envelope_id = ?`
    )
    .all(partyId, envelopeId);
  const rows = placed.length
    ? placed
    : db
        .prepare(
          `SELECT tf.label, tf.field_type, fv.value
           FROM field_values fv
           JOIN template_fields tf ON tf.id = fv.field_id
           WHERE fv.party_id = ? AND fv.envelope_id = ?`
        )
        .all(partyId, envelopeId);
  return rows
    .filter((field) => {
      const value = String(field.value || "").trim();
      return value && !["signature", "initials", "attachment"].includes(field.field_type) && !value.startsWith("data:");
    })
    .map((field) => ({ label: field.label || "Detail", value: String(field.value).trim() }));
}

function clientDocuments(partyId) {
  const files = db
    .prepare(
      `SELECT f.id, f.original_name, f.mime, f.uploaded_at, r.requirement_key, r.label
       FROM evidence_files f
       JOIN evidence_requirements r ON r.id = f.requirement_id
       WHERE f.party_id = ? AND f.deleted_at IS NULL
       ORDER BY f.uploaded_at ASC`
    )
    .all(partyId);
  return CLIENT_DOCUMENTS.map(([key, label]) => {
    const file = files.filter((item) => item.requirement_key === key).at(-1);
    return {
      key,
      label,
      file: file
        ? {
            id: file.id,
            original_name: file.original_name || label,
            mime: file.mime || "",
            uploaded_at: file.uploaded_at || "",
          }
        : null,
    };
  });
}

function clientContracts(row) {
  return clientParties(row).map((party) => ({
    id: party.envelope_id,
    title: party.title || "Contract",
    status: party.contract_status || "",
    broker_name: brokerName(party.entity_id),
    contract_type_label: contractTypeLabel(party.contract_type),
    next_step: clientNextStep(party),
    company_name: party.company_name || "",
    company_number: party.company_number || "",
    registered_office: party.registered_office || "",
    signer_name: party.signer_name || "",
    signed_on: party.signed_on || "",
    fields: clientFields(party.id, party.envelope_id),
    documents: clientDocuments(party.id),
  }));
}

export function readClientSubmittedFile(clientId, fileId) {
  const row = partyRow(clientId);
  if (!row || row.kind !== "client") return null;
  const partyIds = clientParties(row).map((party) => party.id);
  if (!partyIds.length) return null;
  return (
    db
      .prepare(
        `SELECT * FROM evidence_files
         WHERE id = ? AND deleted_at IS NULL AND party_id IN (${partyIds.map(() => "?").join(",")})`
      )
      .get(fileId, ...partyIds) || null
  );
}

function brokerName(entityId) {
  if (!entityId) return "";
  return db.prepare("SELECT display_name FROM entities WHERE id = ?").get(entityId)?.display_name || "";
}

/** A trading-as name stays when Companies House returns the legal name it is based on. */
function keptCompanyName(legalName, currentName) {
  const current = String(currentName || "").trim();
  const legal = String(legalName || "").trim();
  const match = current.match(/^(.*?)\s*\(trading as [^)]+\)\s*$/i);
  if (match && legal && match[1].trim().toLowerCase() === legal.toLowerCase()) return current;
  return legal || current;
}

function ownedBrokerId(kind, input, existing) {
  const label = kind === "supplier" ? "supplier" : "contractor";
  const requested = input.entity_id || input.entityId || existing?.entity_id || "";
  const broker = db.prepare("SELECT id FROM entities WHERE id = ? AND is_active = 1").get(requested);
  if (!broker) throw new Error(`Choose the broker this ${label} belongs to`);
  if (existing?.entity_id && existing.entity_id !== broker.id) {
    throw new Error(`This ${label} belongs to another broker`);
  }
  return broker.id;
}

/** Whether this contractor is the Contractor on any 4-way contract. */
function onFourWay(row) {
  if (row.kind !== "contractor") return false;
  return Boolean(
    db
      .prepare(
        `SELECT 1 FROM envelope_parties p
         JOIN template_roles r ON r.id = p.role_id
         JOIN envelopes e ON e.id = p.envelope_id
         WHERE e.party_shape = 'four' AND r.role_key = 'supplier'
           AND (p.directory_party_id = ? OR (p.directory_party_id IS NULL AND lower(p.company_name) = lower(?)))
         LIMIT 1`
      )
      .get(row.id, row.company_name)
  );
}

/** Each policy asked for on this kind of company, with whatever has been entered for it. */
export function insuranceFor(row) {
  const saved = parseJson(row?.insurance_json, {}) || {};
  return (INSURANCE_POLICIES[row?.kind] || []).map(([key, label, certificate]) => ({
    key,
    label,
    certificate,
    insurer: saved[key]?.insurer || "",
    policyNumber: saved[key]?.policyNumber || "",
    cover: Number.isFinite(saved[key]?.cover) ? saved[key].cover : null,
    expiresOn: saved[key]?.expiresOn || "",
    continuous: Boolean(saved[key]?.continuous),
    startedOn: saved[key]?.startedOn || "",
  }));
}

const policyComplete = (policy) =>
  Boolean(policy.insurer && policy.policyNumber && policy.cover != null && (policy.expiresOn || policy.continuous));

/** The PAYE reference and the insurance details, saved apart from the company and signatory. */
export function savePartyDetails(partyId, input = {}) {
  const party = partyRow(partyId);
  if (!party || (party.kind !== "contractor" && party.kind !== "supplier")) throw new Error("Company record not found");
  const typed = String(input.payeReference ?? "").replace(/\s+/g, "").toUpperCase();
  if (typed && !/^\d{3}\/[A-Z0-9]{1,10}$/.test(typed)) throw new Error("PAYE reference should look like 123/AB45678");
  const paye = typed || party.paye_reference || "";
  db.prepare("UPDATE directory_parties SET paye_reference = ? WHERE id = ?").run(paye, partyId);
  return getPartyRecord(partyId);
}

const emptyPolicy = () => ({
  insurer: "",
  policyNumber: "",
  cover: null,
  expiresOn: "",
  continuous: false,
  startedOn: "",
});

/** Reads insurer, policy number, cover, period and any HMRC reference from the insurance files. */
export async function refreshInsuranceDetails(partyId) {
  const party = partyRow(partyId);
  if (!party || party.kind !== "contractor") return;
  const files = db
    .prepare(
      "SELECT * FROM party_files WHERE party_id = ? AND source = 'upload' AND requirement_key = 'insurance_certificates' ORDER BY created_at"
    )
    .all(partyId);
  if (!files.length) return;
  const readings = [];
  for (const file of files) {
    let reading = storedReading(file);
    if (!reading?.policies && file.mime === "application/pdf") {
      try {
        reading = await readInsurancePdf(readBytes(file.storage_ref));
        db.prepare("UPDATE party_files SET reading_json = ? WHERE id = ?").run(JSON.stringify(reading), file.id);
      } catch {
        reading = { readable: false, parts: {}, policies: {}, payeReference: "" };
      }
    }
    if (reading) readings.push(reading);
  }
  const merged = mergeInsuranceReadings(readings);
  const insurance = {};
  for (const [key] of INSURANCE_POLICIES.contractor) {
    const found = merged.policies[key] || emptyPolicy();
    insurance[key] = {
      insurer: String(found.insurer || "").slice(0, 120),
      policyNumber: String(found.policyNumber || "").slice(0, 60),
      cover: Number.isFinite(found.cover) ? found.cover : null,
      expiresOn: found.continuous ? "" : found.expiresOn || "",
      continuous: Boolean(found.continuous),
      startedOn: found.startedOn || "",
    };
  }
  const next = JSON.stringify(insurance);
  if (next !== (party.insurance_json || "")) {
    db.prepare("UPDATE directory_parties SET insurance_json = ? WHERE id = ?").run(next, partyId);
  }
  if (merged.payeReference && merged.payeReference !== party.paye_reference) {
    db.prepare("UPDATE directory_parties SET paye_reference = ? WHERE id = ?").run(merged.payeReference, partyId);
  }
}

function safeCount(json) {
  try {
    const value = JSON.parse(json || "[]");
    return Array.isArray(value) ? value.length : 0;
  } catch {
    return 0;
  }
}

export function listPartyRecords(kind) {
  if (!["contractor", "supplier", "client"].includes(kind)) throw new Error("Choose a contractor, a supplier or a client");
  return db
    .prepare("SELECT * FROM directory_parties WHERE kind = ? ORDER BY company_name")
    .all(kind)
    .map(serializeRecord);
}

export function getPartyRecord(id) {
  const row = partyRow(id);
  if (!row || !["contractor", "supplier", "client"].includes(row.kind)) {
    throw new Error("Company record not found");
  }
  return serializeRecord(row);
}

export function savePartyRecord(kind, input) {
  if (kind !== "contractor" && kind !== "supplier") {
    throw new Error("Documents are added on a contractor or a supplier");
  }
  const companyName = String(input.company_name || "").trim();
  const signerName = String(input.signer_name || "").trim();
  const signerRole = String(input.signer_role || "director").trim();
  const signerEmail = String(input.signer_email || "").trim();
  const companyNumber = input.company_number ? normaliseCompanyNumber(input.company_number) : "";
  if (!companyName) throw new Error("Company name is required");
  if (!signerName) throw new Error("Signatory is required");
  if (!["director", "authorised_signatory"].includes(signerRole)) {
    throw new Error("Role must be director, or authorised signatory");
  }
  if (!signerEmail.includes("@")) throw new Error("A valid email is required");
  const entityId =
    kind === "contractor" || kind === "supplier"
      ? ownedBrokerId(kind, input, input.id ? partyRow(input.id) : null)
      : null;
  if (input.id) {
    const existing = partyRow(input.id);
    if (!existing || existing.kind !== kind) throw new Error("Company record not found");
    const normalName = input.normal_name === undefined ? existing.normal_name || "" : String(input.normal_name).trim();
    dropSignatureIfSignerChanged(existing, signerName);
    db.prepare(
      `UPDATE directory_parties
       SET company_name = ?, company_number = ?, signer_name = ?, signer_role = ?, signer_email = ?, normal_name = ?, entity_id = ?
       WHERE id = ?`
    ).run(companyName, companyNumber, signerName, signerRole, signerEmail, normalName, entityId || existing.entity_id, existing.id);
    return serializeRecord(partyRow(existing.id));
  }
  const id = newId();
  db.prepare(
    `INSERT INTO directory_parties (
      id, kind, company_name, company_number, signer_name, signer_role, signer_email, normal_name, entity_id, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(id, kind, companyName, companyNumber, signerName, signerRole, signerEmail, String(input.normal_name || "").trim(), entityId, now());
  return serializeRecord(partyRow(id));
}

function removeStored(file) {
  removeBytes(file.storage_ref);
}

export async function refreshPartyRegistry(partyId) {
  const party = partyRow(partyId);
  if (!party) throw new Error("Company record not found");
  if (!party.company_number) throw new Error("Add the company number first");
  const number = normaliseCompanyNumber(party.company_number);
  const record = await fetchCompanyRecord(number);
  let sanctions = null;
  let sanctionsError = "";
  try {
    sanctions = await screenNames({
      companyName: record.profile.legalName || party.company_name,
      previousNames: record.profile.previousNames.map((item) => item.name),
      companyNumber: number,
      people: [...record.officers, ...record.pscs],
    });
  } catch (err) {
    sanctionsError = err.message;
  }

  const previous = db
    .prepare("SELECT * FROM party_files WHERE party_id = ? AND source = 'companies_house'")
    .all(partyId);
  for (const file of previous) removeStored(file);
  db.prepare("DELETE FROM party_files WHERE party_id = ? AND source = 'companies_house'").run(partyId);

  const failures = [];
  for (const filing of record.filings) {
    try {
      const bytes = await downloadFiling(filing.pdfUrl);
      const stored = writeBytes("registry", `${partyId}-${filing.type}-${storedName(filing)}.pdf`, bytes);
      db.prepare(
        `INSERT INTO party_files (
          id, party_id, source, requirement_key, label, original_name, mime, storage_ref, file_hash,
          source_ref, created_at
        ) VALUES (?, ?, 'companies_house', ?, ?, ?, 'application/pdf', ?, ?, ?, ?)`
      ).run(
        newId(),
        partyId,
        filing.key,
        `${filingLabel(filing.key, filing.type)} — ${filing.date || filing.type}`,
        filing.description || `${filing.type}.pdf`,
        stored.storageRef,
        stored.sha256,
        filing.filingId || stored.sha256,
        now()
      );
    } catch (err) {
      failures.push(`${filing.type}: ${err.message}`);
    }
  }

  const error = [sanctionsError, ...failures].filter(Boolean).join("; ");
  db.prepare(
    `INSERT INTO party_registry (
      party_id, company_number, legal_name, status, incorporated_on, registered_office, company_type,
      profile_json, officers_json, psc_json, sanctions_json, fetched_at, error
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(party_id) DO UPDATE SET
      company_number = excluded.company_number,
      legal_name = excluded.legal_name,
      status = excluded.status,
      incorporated_on = excluded.incorporated_on,
      registered_office = excluded.registered_office,
      company_type = excluded.company_type,
      profile_json = excluded.profile_json,
      officers_json = excluded.officers_json,
      psc_json = excluded.psc_json,
      sanctions_json = excluded.sanctions_json,
      fetched_at = excluded.fetched_at,
      error = excluded.error`
  ).run(
    partyId,
    number,
    record.profile.legalName || party.company_name,
    record.profile.status,
    record.profile.incorporatedOn,
    record.profile.registeredOffice,
    record.profile.companyType,
    JSON.stringify(record.profile),
    JSON.stringify(record.officers),
    JSON.stringify(record.pscs),
    sanctions ? JSON.stringify(sanctions) : null,
    now(),
    error
  );
  db.prepare(
    "UPDATE directory_parties SET company_name = ?, company_number = ?, registered_office = ? WHERE id = ?"
  ).run(
    keptCompanyName(record.profile.legalName, party.company_name),
    number,
    record.profile.registeredOffice || party.registered_office || "",
    partyId
  );
  return getPartyRecord(partyId);
}

function storedName(filing) {
  return `${filing.date || "filing"}`.replace(/[^\w]+/g, "").slice(0, 24);
}

export async function savePartyUpload(partyId, requirementKey, file) {
  const party = partyRow(partyId);
  if (!party) throw new Error("Company record not found");
  const allowed = [
    ...(PARTY_UPLOADS[party.kind] || []),
    ...(FOUR_WAY_UPLOADS[party.kind] || []),
    ...(SIGNING_UPLOADS[party.kind] || []),
  ];
  const match = allowed.find(([key]) => key === requirementKey);
  if (!match) throw new Error("That document is not requested for this company");
  if (!file?.buffer?.length) throw new Error("Choose a file");
  const mime = file.mimetype || "application/octet-stream";
  if (!["application/pdf", "image/jpeg", "image/png"].includes(mime)) {
    throw new Error("Upload a PDF or an image");
  }
  const adding = requirementKey === "insurance_certificates";
  if (!adding) {
    const previous = db
      .prepare(
        "SELECT * FROM party_files WHERE party_id = ? AND source = 'upload' AND requirement_key = ?"
      )
      .all(partyId, requirementKey);
    for (const old of previous) removeStored(old);
    db.prepare(
      "DELETE FROM party_files WHERE party_id = ? AND source = 'upload' AND requirement_key = ?"
    ).run(partyId, requirementKey);
  }
  const reading = adding
    ? mime === "application/pdf"
      ? await readInsurancePdf(file.buffer)
      : { readable: false, parts: { el: false, pl: false, pi: false, premium: false } }
    : null;
  const stored = writeBytes("registry", `${partyId}-${requirementKey}-${file.originalname || "file"}`, file.buffer);
  db.prepare(
    `INSERT INTO party_files (
      id, party_id, source, requirement_key, label, original_name, mime, storage_ref, file_hash, created_at, reading_json
    ) VALUES (?, ?, 'upload', ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    newId(),
    partyId,
    requirementKey,
    match[1],
    file.originalname || match[1],
    mime,
    stored.storageRef,
    stored.sha256,
    now(),
    reading ? JSON.stringify(reading) : null
  );
  if (adding) await refreshInsuranceDetails(partyId);
  return getPartyRecord(partyId);
}

export async function deletePartyUpload(partyId, fileId) {
  const file = db.prepare("SELECT * FROM party_files WHERE id = ? AND party_id = ?").get(fileId, partyId);
  if (!file) throw new Error("File not found");
  removeStored(file);
  db.prepare("DELETE FROM party_files WHERE id = ?").run(fileId);
  if (file.requirement_key === "insurance_certificates") {
    const left = db
      .prepare(
        "SELECT id FROM party_files WHERE party_id = ? AND source = 'upload' AND requirement_key = 'insurance_certificates'"
      )
      .all(partyId);
    if (!left.length) {
      const cleared = {};
      for (const [key] of INSURANCE_POLICIES.contractor) cleared[key] = emptyPolicy();
      db.prepare("UPDATE directory_parties SET insurance_json = ? WHERE id = ?").run(JSON.stringify(cleared), partyId);
    } else {
      await refreshInsuranceDetails(partyId);
    }
  }
  return getPartyRecord(partyId);
}

/** Removes a contractor, supplier or client record. Contracts already issued keep their own copy. */
export function deletePartyRecord(id) {
  const row = partyRow(id);
  if (!row || !["contractor", "supplier", "client"].includes(row.kind)) {
    throw new Error("Company record not found");
  }
  const files = db.prepare("SELECT * FROM party_files WHERE party_id = ?").all(id);
  db.prepare("DELETE FROM library_templates WHERE broker_party_id = ? OR contractor_party_id = ?").run(id, id);
  db.prepare("DELETE FROM party_files WHERE party_id = ?").run(id);
  db.prepare("DELETE FROM party_registry WHERE party_id = ?").run(id);
  if (row.signature_ref) removeBytes(row.signature_ref);
  db.prepare("DELETE FROM directory_parties WHERE id = ?").run(id);
  for (const file of files) removeStored(file);
}

export function readPartyFile(partyId, fileId) {
  const file = db
    .prepare("SELECT * FROM party_files WHERE id = ? AND party_id = ?")
    .get(fileId, partyId);
  if (!file) return null;
  return file;
}

function directoryForEnvelopeParty(party, entityId) {
  if (party?.directory_party_id) {
    const linked = partyRow(party.directory_party_id);
    if (linked) return linked;
  }
  const kind = KIND_FOR_ROLE[party?.role_key];
  if (!kind || !party?.company_name) return null;
  if ((kind === "contractor" || kind === "supplier") && entityId) {
    const owned = db
      .prepare(
        `SELECT * FROM directory_parties
         WHERE kind = ? AND entity_id = ? AND lower(company_name) = lower(?)
         ORDER BY created_at DESC LIMIT 1`
      )
      .get(kind, entityId, party.company_name);
    if (owned) return owned;
  }
  const found = db
    .prepare(
      `SELECT * FROM directory_parties
       WHERE kind = ? AND lower(company_name) = lower(?)
       ORDER BY created_at DESC LIMIT 1`
    )
    .get(kind, party.company_name);
  if (found && (kind === "contractor" || kind === "supplier") && entityId && found.entity_id && found.entity_id !== entityId) {
    return null;
  }
  return found || null;
}

function checksFor(envelopeId) {
  const rows = db.prepare("SELECT * FROM envelope_doc_checks WHERE envelope_id = ?").all(envelopeId);
  return Object.fromEntries(rows.map((row) => [row.doc_key, row]));
}

export function packSources(envelopeId) {
  const envelope = db.prepare("SELECT * FROM envelopes WHERE id = ?").get(envelopeId);
  const parties = db
    .prepare(
      `SELECT p.*, r.role_key
       FROM envelope_parties p
       JOIN template_roles r ON r.id = p.role_id
       WHERE p.envelope_id = ?`
    )
    .all(envelopeId);
  const byRole = Object.fromEntries(parties.map((party) => [party.role_key, party]));
  const documents = [];
  const missing = [];
  const records = [];
  const roles = envelope?.party_shape === "four" ? ["supplier", "spv"] : ["supplier"];
  for (const roleKey of roles) {
    const party = byRole[roleKey];
    const kind = KIND_FOR_ROLE[roleKey];
    const label = PARTY_LABELS[roleKey] || roleKey;
    if (!party) {
      missing.push(`${label} is missing from this contract`);
      continue;
    }
    const record = directoryForEnvelopeParty({ ...party, role_key: roleKey }, envelope?.entity_id);
    const href = record ? `/${kind === "contractor" ? "contractors" : "suppliers"}/${record.id}` : "";
    if (!record) {
      missing.push(`Save ${party.company_name || label} as a ${kind} and add the company number`);
      records.push({ roleKey, label, companyName: party.company_name, directoryId: null, href });
      continue;
    }
    const insurance = insuranceFor(record);
    records.push({
      roleKey,
      label,
      companyName: record.company_name,
      normalName: record.normal_name || "",
      directoryId: record.id,
      companyNumber: record.company_number || "",
      payeReference: record.paye_reference || "",
      insurance,
      href,
    });
    const registry = registryRow(record.id);
    if (!record.company_number) {
      missing.push(`${label}: add the company number`);
    } else if (!registry?.fetched_at) {
      missing.push(`${label}: fetch Companies House`);
    } else if (
      [...parseJson(registry.officers_json, []), ...parseJson(registry.psc_json, [])].some(
        (person) => !("identityVerified" in person)
      )
    ) {
      missing.push(`${label}: fetch Companies House again for identity verification`);
    }
    const employerRole = envelope?.party_shape === "four" ? "spv" : "supplier";
    if (roleKey === employerRole && !record.paye_reference) missing.push(`${label}: PAYE reference`);
    for (const policy of insurance.filter((item) => !policyComplete(item))) {
      missing.push(`${label}: ${policy.label} insurer, policy number, cover and period`);
    }
    const files = filesFor(record.id);
    for (const file of files.filter((item) => item.source === "companies_house")) {
      documents.push(docFromFile(roleKey, label, record, file));
    }
    if (registry?.sanctions_json) {
      documents.push({
        key: `sanctions:${record.id}`,
        roleKey,
        roleLabel: label,
        companyName: record.company_name,
        label: "UK Sanctions List search",
        source: "sanctions",
        virtual: "sanctions",
        partyId: record.id,
      });
    }
    const uploads = [...(PARTY_UPLOADS[kind] || []), ...(envelope?.party_shape === "four" ? FOUR_WAY_UPLOADS[kind] || [] : [])];
    for (const [key, uploadLabel] of uploads) {
      const group = files.filter((item) => item.source === "upload" && item.requirement_key === key);
      if (key === "insurance_certificates") {
        const statement = insuranceStatement(group.map(storedReading));
        if (!group.length) missing.push(`${label}: ${uploadLabel}`);
        else if (statement.missing.length) missing.push(`${label}: insurance ${statement.line}`);
        for (const file of group) documents.push({ ...docFromFile(roleKey, label, record, file), label: uploadLabel });
        continue;
      }
      const file = group.at(-1);
      if (!file) {
        if (key !== "payroll_chain") missing.push(`${label}: ${uploadLabel}`);
        continue;
      }
      documents.push({ ...docFromFile(roleKey, label, record, file), label: uploadLabel });
    }
    if (roleKey === "supplier") {
      documents.push({
        key: `chain-map:${record.id}`,
        roleKey,
        roleLabel: label,
        companyName: record.company_name,
        label: "Chain map",
        source: "generated",
        virtual: "chain_map",
        partyId: record.id,
        envelopeId,
      });
    }
  }
  const saved = checksFor(envelopeId);
  for (const doc of documents) {
    const check = saved[doc.key];
    doc.checkedOn = check?.checked_on || "";
    doc.receivedOn =
      doc.virtual === "sanctions" ? doc.checkedOn : check?.received_on || (doc.virtual === "chain_map" ? localDay() : "");
    if (doc.virtual === "chain_map" && !doc.checkedOn) doc.checkedOn = check?.checked_on || localDay();
    doc.checkedBy = check?.checked_by || "";
    if (!doc.receivedOn || !doc.checkedOn) {
      missing.push(`${doc.roleLabel}: received and checked dates for ${doc.label}`);
    }
    if (doc.virtual === "sanctions" && doc.checkedOn) {
      const published = listPublishedOn(registryBundle(doc.partyId)?.sanctions?.listedOn);
      if (published && doc.checkedOn < published) {
        missing.push(
          `${doc.roleLabel}: the sanctions search is dated before the list it used was published (${published.split("-").reverse().join("/")})`
        );
      }
    }
  }
  return { documents, missing, records, byRole };
}

/** The list's report date ("24-Nov-2026") as YYYY-MM-DD. */
function listPublishedOn(value) {
  const ms = Date.parse(String(value || "").replace(/-/g, " "));
  if (Number.isNaN(ms)) return "";
  const day = new Date(ms);
  return `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, "0")}-${String(day.getDate()).padStart(2, "0")}`;
}

function docFromFile(roleKey, label, record, file) {
  return {
    key:
      file.source === "companies_house" && file.source_ref
        ? `filing:${record.id}:${file.source_ref}`
        : `file:${file.id}`,
    roleKey,
    roleLabel: label,
    companyName: record.company_name,
    label: file.label,
    source: file.source,
    requirementKey: file.requirement_key || "",
    fileId: file.id,
    partyId: record.id,
    originalName: file.original_name,
    mime: file.mime,
    storageRef: file.storage_ref,
  };
}

export function saveDocChecks(envelopeId, checks, reviewer = "") {
  if (!Array.isArray(checks)) throw new Error("Add a received date and a checked date for each document");
  const current = packSources(envelopeId);
  const allowed = new Set(current.documents.map((doc) => doc.key));
  const upsert = db.prepare(
    `INSERT INTO envelope_doc_checks (envelope_id, doc_key, received_on, checked_on, checked_by)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(envelope_id, doc_key) DO UPDATE SET
       received_on = excluded.received_on,
       checked_by = CASE
         WHEN envelope_doc_checks.checked_on IS excluded.checked_on AND envelope_doc_checks.checked_by IS NOT NULL
         THEN envelope_doc_checks.checked_by
         ELSE excluded.checked_by
       END,
       checked_on = excluded.checked_on`
  );
  for (const check of checks) {
    if (!allowed.has(check.key)) continue;
    const checked = String(check.checkedOn || "").trim();
    const received = check.key.startsWith("sanctions:") ? checked : String(check.receivedOn || "").trim();
    if (received && !/^\d{4}-\d{2}-\d{2}$/.test(received)) {
      throw new Error("Received date must be a calendar date");
    }
    if (checked && !/^\d{4}-\d{2}-\d{2}$/.test(checked)) {
      throw new Error("Checked date must be a calendar date");
    }
    const local = new Date();
    const today = `${local.getFullYear()}-${String(local.getMonth() + 1).padStart(2, "0")}-${String(local.getDate()).padStart(2, "0")}`;
    if ((received && received > today) || (checked && checked > today)) {
      throw new Error("Received and checked dates cannot be in the future");
    }
    if (received && checked && checked < received) {
      throw new Error("A document cannot be checked before it was received");
    }
    upsert.run(envelopeId, check.key, received || null, checked || null, checked ? reviewer || null : null);
  }
  return packSources(envelopeId);
}

export function registryBundle(partyId) {
  const registry = registryRow(partyId);
  if (!registry) return null;
  return {
    profile: parseJson(registry.profile_json, {}),
    officers: parseJson(registry.officers_json, []),
    pscs: parseJson(registry.psc_json, []),
    sanctions: parseJson(registry.sanctions_json, null),
  };
}

function parseJson(value, fallback) {
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}

export function roleKind(roleKey) {
  return KIND_FOR_ROLE[roleKey] || null;
}

export function kindRole(kind) {
  return ROLE_FOR_KIND[kind] || null;
}
