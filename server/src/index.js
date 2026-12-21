import express from "express";
import cors from "cors";
import multer from "multer";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { db, newId, now, sha256, parseJson } from "./db.js";
import { maskedDatabaseHost, redactDatabaseUrl } from "./databaseUrl.js";
import { appendEvent } from "./events.js";
import {
  bakeEnvelope,
  bakeForIssue,
  bakeInSignedPack,
  resolveBrandPack,
  getMasterTemplate,
  listAppendices,
} from "./bake.js";
import {
  CONSENT_TEXT,
  applySignatureAndCompleteParty,
  assertSignsByLink,
  evidenceChecklist,
  evidenceGateOpen,
  getActionableParty,
  inviteParty,
  remindClient,
  issuePartyToken,
  resolveToken,
  signingDatesFor,
  startSigningInvites,
} from "./signing.js";
import { ensureSeed, ensureSigningEvidence } from "./seed.js";
import { isPublicApi, login, logout, userFromRequest } from "./auth.js";
import { firstPagePdf, lookupCompany } from "./companiesHouse.js";
import { pageShape } from "./pageShape.js";
import { buildChainMapPdf, buildContractorChainMapPdf } from "./chainMap.js";
import { localDay } from "./ddChecks.js";
import { coverRow, coverView, deleteDocumentCover, saveDocumentCover } from "./documentCovers.js";
import { missingEngagement, storedFee, storedPaymentModels, wordContractNeeds } from "./wordContract.js";
import {
  deletePackTemplate,
  packTemplateFor,
  paymentModelsChanged,
  readWordPackFile,
  removeWordPackFile,
  savePackTemplate,
  saveWordPack,
  saveWordPackFile,
} from "./wordPack.js";
import { readSignatureInput } from "./signatureInput.js";
import {
  contractFromLibrary,
  deleteLibraryTemplate,
  listDirectory,
  listLibrary,
  saveBrokerSignatory,
  saveLibraryTemplate,
  serializeParty,
} from "./library.js";
import { SIGN_ORDER, SIGNS_BY_LINK } from "./parties.js";
import { clearPartySignature, gapMessage, readPartySignature, savePartySignature, savedSignatureGaps } from "./savedSignatures.js";
import {
  getPartyRecord,
  listPartyRecords,
  readClientSubmittedFile,
  readPartyFile,
  refreshPartyRegistry,
  saveDocChecks,
  savePartyDetails,
  savePartyRecord,
  deletePartyRecord,
  deletePartyUpload,
  refreshInsuranceDetails,
  savePartyUpload,
} from "./partyRecords.js";
import {
  addNameChange,
  assertContractMayBeIssued,
  assertDdEditable,
  assertPackOpen,
  compileDueDiligence,
  confirmWorkerArrangement,
  diligenceSession,
  dueDiligenceState,
  readDueDiligence,
  removeNameChange,
  saveDiligenceSettings,
  saveDueDiligenceFile,
  savePepCheck,
  setOfficeChanged,
  signDueDiligence,
  submitDueDiligence,
} from "./dueDiligence.js";
import { seedDefaultEmailTemplates, listOutboundEmails } from "./mail.js";
import { readBytes, removeBytes, writeBytes } from "./storage.js";
import { fetchRemoteImageDataUrl, normalizeGmailSignature } from "./gmailSignature.js";
import {
  confirmVerifyCode,
  ensureVerifyToken,
  latestVerifyEmail,
  sendVerifyCode,
  serializeDomainVerify,
  clearVerification,
  verifyDns,
} from "./domainVerify.js";
import { mergeSmtp, smtpConfig, verifySmtp, deliverMail } from "./smtp.js";
import {
  createComplianceCompany,
  deleteComplianceCompany,
  findComplianceCompany,
  getComplianceCompany,
  publicCompliance,
  saveComplianceCompany,
} from "./compliance.js";
import {
  applyAppendixPdfFields,
  applyMasterPdfFields,
  fieldsForParty,
  getSignField,
  listAppendixFields,
} from "./documentFields.js";
import {
  addSchedule,
  brokerContracts,
  contractTemplateFor,
  contractType,
  contractTypeLabel,
  deleteBrokerMaster,
  saveBrokerMaster,
  schedulesForContract,
  storedScheduleTypes,
  updateBrokerMaster,
} from "./contractTemplates.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 8787);
const isProd = process.env.NODE_ENV === "production";
const BASE_URL = process.env.PUBLIC_BASE_URL || `http://localhost:${PORT}`;

function assetMime(file) {
  const name = String(file.originalname || "").toLowerCase();
  const mime = String(file.mimetype || "").toLowerCase();
  const head = file.buffer
    ? file.buffer.subarray(0, 256).toString("utf8").trimStart()
    : "";
  if (name.endsWith(".svg") || mime.includes("svg") || /^<svg[\s>]|^<\?xml[\s\S]*<svg[\s>]/i.test(head)) {
    return "image/svg+xml";
  }
  if (mime && mime !== "application/octet-stream") return mime;
  if (name.endsWith(".png")) return "image/png";
  if (name.endsWith(".jpg") || name.endsWith(".jpeg")) return "image/jpeg";
  if (name.endsWith(".gif")) return "image/gif";
  if (name.endsWith(".webp")) return "image/webp";
  if (name.endsWith(".pdf")) return "application/pdf";
  if (name.endsWith(".docx")) {
    return "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
  }
  if (name.endsWith(".doc")) return "application/msword";
  return mime || "application/octet-stream";
}

function publicBase(req) {
  if (process.env.PUBLIC_BASE_URL) return process.env.PUBLIC_BASE_URL.replace(/\/$/, "");
  const proto = (req.headers["x-forwarded-proto"] || req.protocol || "http")
    .toString()
    .split(",")[0]
    .trim();
  const host = (req.headers["x-forwarded-host"] || req.headers.host || `localhost:${PORT}`)
    .toString()
    .split(",")[0]
    .trim();
  return `${proto}://${host}`;
}

await ensureSeed();

const app = express();
app.set("case sensitive routing", true);
app.use(cors({ origin: true, credentials: true }));
app.use(express.json({ limit: "20mb" }));
app.use((req, res, next) => {
  const pathName = String(req.path || "").toLowerCase();
  if (!pathName.startsWith("/api")) return next();
  if (isPublicApi(req) || pathName.startsWith("/api/auth/")) return next();
  const user = userFromRequest(req);
  if (!user) return res.status(401).json({ error: "Sign in required" });
  req.user = user;
  next();
});

app.post("/api/auth/login", (req, res) => {
  try {
    const result = login(req.body?.email, req.body?.password);
    res.setHeader("Set-Cookie", result.cookie);
    res.json({ user: result.user });
  } catch (err) {
    res.status(401).json({ error: err.message || "Sign in failed" });
  }
});

app.post("/api/auth/logout", (req, res) => {
  res.setHeader("Set-Cookie", logout(req));
  res.json({ ok: true });
});

app.get("/api/auth/me", (req, res) => {
  const user = userFromRequest(req);
  if (!user) return res.status(401).json({ error: "Sign in required" });
  res.json({ user });
});

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 20 * 1024 * 1024 },
});

// IP addresses are not recorded for any party, so nothing downstream receives one.
function clientMeta(req) {
  return {
    ip: null,
    userAgent: req.headers["user-agent"] || "unknown",
  };
}

const TOKEN_WINDOW_MS = 60 * 1000;
const TOKEN_FAIL_LIMIT = 10;
const TOKEN_OK_LIMIT = 120;
const tokenBuckets = new Map();

function bucketCount(key) {
  const nowMs = Date.now();
  const recent = (tokenBuckets.get(key) || []).filter((time) => nowMs - time < TOKEN_WINDOW_MS);
  tokenBuckets.set(key, recent);
  if (tokenBuckets.size > 4000) {
    for (const [name, times] of tokenBuckets) {
      if (!times.some((time) => nowMs - time < TOKEN_WINDOW_MS)) tokenBuckets.delete(name);
    }
  }
  return recent.length;
}

function bucketPush(key) {
  const recent = tokenBuckets.get(key) || [];
  recent.push(Date.now());
  tokenBuckets.set(key, recent);
  return recent.length;
}

// The published host's files do not say that it sets X-Forwarded-For, so that
// header is not trusted. The only address used here is the TCP peer. The value
// stays in this process and is never written to the database.
function clientAddressKey(req) {
  return sha256(req.socket?.remoteAddress || "unknown");
}

function guardTokenLink(req, res, next) {
  const pathName = req.path || "";
  if (!pathName.startsWith("/api/sign/") && !pathName.startsWith("/api/diligence/")) return next();
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Content-Security-Policy", "sandbox");
  const raw = decodeURIComponent(pathName.split("/")[3] || "");
  const tokenKey = sha256(raw);
  const addressKey = clientAddressKey(req);
  const token = resolveToken(raw);
  if (!token) {
    if (
      bucketCount(`fail-address:${addressKey}`) >= TOKEN_FAIL_LIMIT ||
      bucketCount(`fail-token:${tokenKey}`) >= TOKEN_FAIL_LIMIT
    ) {
      return res.status(429).json({ error: "Request rejected" });
    }
    bucketPush(`fail-address:${addressKey}`);
    bucketPush(`fail-token:${tokenKey}`);
    return next();
  }
  if (bucketCount(`ok-token:${tokenKey}`) >= TOKEN_OK_LIMIT) {
    return res.status(429).json({ error: "Request rejected" });
  }
  bucketPush(`ok-token:${tokenKey}`);
  next();
}

app.use(guardTokenLink);

function recordTokenAccess(token) {
  appendEvent({
    envelopeId: token.envelope_id,
    partyId: token.party_id,
    actor: "party",
    eventType: "link_opened",
    metadata: {},
  });
}

function brokerDiligenceUrl(envelopeId, baseUrl) {
  const broker = db
    .prepare(
      `SELECT p.id
       FROM envelope_parties p
       JOIN template_roles r ON r.id = p.role_id
       WHERE p.envelope_id = ? AND r.role_key = 'agency'`
    )
    .get(envelopeId);
  if (!broker) throw new Error("This contract has no broker");
  const envelope = db.prepare("SELECT * FROM envelopes WHERE id = ?").get(envelopeId);
  assertPackOpen(envelope);
  const token = issuePartyToken(broker.id);
  return { url: `${baseUrl}/diligence/${token.raw}`, path: `/diligence/${token.raw}` };
}

function fileNameFromRef(ref) {
  const value = String(ref || "").replace(/^local:\/\//, "");
  const parts = value.split(/[/\\]/);
  return parts[parts.length - 1] || "document.pdf";
}

function storedMime(storageRef, fallback = "application/octet-stream") {
  const ref = String(storageRef || "").replace(/\\/g, "/").replace(/^local:\/\//, "").replace(/^\/+/, "");
  const row = db.prepare("SELECT mime_type FROM stored_files WHERE storage_ref = ?").get(ref);
  return row?.mime_type || fallback;
}

const MIME_EXTENSION = {
  "application/pdf": ".pdf",
  "image/png": ".png",
  "image/jpeg": ".jpg",
  "image/gif": ".gif",
  "image/webp": ".webp",
  "image/svg+xml": ".svg",
  "application/msword": ".doc",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": ".docx",
  "text/plain": ".txt",
  "application/zip": ".zip",
};

function dispositionFilename(filename, contentType) {
  const ext = MIME_EXTENSION[String(contentType || "").toLowerCase()] || "";
  let cleaned = String(filename || "file")
    .replace(/[^\w.\-]+/g, "_")
    .replace(/_+/g, "_")
    .replace(/^[_.]+|[_.]+$/g, "");
  if (!cleaned) cleaned = "file";
  if (ext && !cleaned.toLowerCase().endsWith(ext)) {
    cleaned = cleaned.replace(/\.[a-z0-9]{1,8}$/i, "");
    cleaned = `${cleaned || "file"}${ext}`;
  }
  return cleaned.slice(0, 120);
}

function sendStoredBytes(res, bytes, { contentType = "application/octet-stream", filename = "file" } = {}) {
  const type = contentType || "application/octet-stream";
  const name = dispositionFilename(filename, type);
  const viewable = type === "application/pdf" || (type.startsWith("image/") && type !== "image/svg+xml");
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Content-Type", type);
  res.setHeader("Content-Disposition", `${viewable ? "inline" : "attachment"}; filename="${name}"`);
  if (!viewable) res.setHeader("Content-Security-Policy", "sandbox");
  res.send(bytes);
}

async function sendShape(req, res, bytes, filename) {
  if (String(req.query.shape || "") !== "1") return false;
  try {
    const shape = await pageShape(bytes, filename);
    res.json(shape || { width: 0, height: 0 });
  } catch {
    res.json({ width: 0, height: 0 });
  }
  return true;
}

async function sendStoredPdf(req, res, storageRef, filename) {
  const ref = String(storageRef || "").replace(/^local:\/\//, "");
  const name = filename || fileNameFromRef(ref);
  const bytes = readBytes(ref);
  if (await sendShape(req, res, bytes, name)) return;
  sendStoredBytes(res, bytes, {
    contentType: "application/pdf",
    filename: name,
  });
}

const DATA_COUNTS = [
  "users",
  "entities",
  "compliance_company",
  "templates",
  "directory_parties",
  "party_files",
  "documents",
  "envelopes",
  "stored_files",
  "pack_templates",
  "library_templates",
  "entity_assets",
];

function dataCounts() {
  const counts = {};
  for (const name of DATA_COUNTS) {
    const row = db.prepare(`SELECT count(*)::int AS n FROM ${name}`).get();
    counts[name] = Number(row?.n || 0);
  }
  return counts;
}

function serializeEntity(row) {
  if (!row) return null;
  const {
    domain_verify_code_hash,
    domain_verify_code_expires,
    smtp_pass,
    ...safe
  } = row;
  return {
    ...safe,
    brand: parseJson(row.brand_json, {}),
    domain_verified: Boolean(row.domain_verified),
    is_active: Boolean(row.is_active),
    smtp_configured: Boolean(smtpConfig(row)),
    outlook_available: process.platform === "win32",
    smtp_provider: row.smtp_provider || null,
    ...serializeDomainVerify(row),
  };
}

function getEnvelopeBundle(id) {
  const envelope = db.prepare("SELECT * FROM envelopes WHERE id = ?").get(id);
  if (!envelope) return null;
  const entity = serializeEntity(
    db.prepare("SELECT * FROM entities WHERE id = ?").get(envelope.entity_id)
  );
  const parties = db
    .prepare(
      `SELECT p.*, r.role_key, r.label AS role_label, r.evidence_required, r.signing_order
       FROM envelope_parties p
       JOIN template_roles r ON r.id = p.role_id
       WHERE p.envelope_id = ?
       ORDER BY p.order_index ASC`
    )
    .all(id)
    .map((p) => ({
      ...p,
      evidence_required: Boolean(p.evidence_required),
      signs_by_link: p.role_key === SIGNS_BY_LINK,
    }));
  const documents = db
    .prepare("SELECT * FROM documents WHERE envelope_id = ? ORDER BY created_at ASC")
    .all(id);
  const emails = listOutboundEmails(id);
  const actionable = getActionableParty(id);
  const template = envelope.template_id
    ? db.prepare("SELECT * FROM templates WHERE id = ?").get(envelope.template_id)
    : null;
  const brand = resolveBrandPack(envelope.entity_id, {
    industry: envelope.industry,
    appendixIds: parseJson(envelope.appendix_ids_json, []),
  });
  const appendixIds = parseJson(envelope.appendix_ids_json, []);
  const appendices = listAppendices({ ids: appendixIds });
  const assignedFront = coverView(coverRow(envelope.entity_id, "contract", envelope.contract_type, "front"));
  const assignedBack = coverView(coverRow(envelope.entity_id, "contract", envelope.contract_type, "back"));
  const front = assignedFront
    ? { id: assignedFront.id, name: assignedFront.file_name }
    : envelope.front_cover_id
      ? db.prepare("SELECT * FROM entity_assets WHERE id = ?").get(envelope.front_cover_id)
      : brand.front;
  const back = assignedBack
    ? { id: assignedBack.id, name: assignedBack.file_name }
    : envelope.back_cover_id
      ? db.prepare("SELECT * FROM entity_assets WHERE id = ?").get(envelope.back_cover_id)
      : brand.back;
  const logo = envelope.logo_asset_id
    ? db.prepare("SELECT * FROM entity_assets WHERE id = ?").get(envelope.logo_asset_id)
    : brand.logo;
  return {
    ...envelope,
    contract_type_label: contractTypeLabel(envelope.contract_type),
    contract_needs: wordContractNeeds(template),
    entity,
    template,
    parties,
    documents,
    emails,
    actionable_party_id: actionable?.id || null,
    auto_pack: {
      front,
      back,
      logo,
      appendices,
      industry: envelope.industry || brand.industry,
    },
    due_diligence: dueDiligenceState(id),
    signature_gaps: ["draft", "ready"].includes(envelope.status) ? savedSignatureGaps(id) : [],
  };
}

app.get("/api/health", (_req, res) => {
  res.json({ ok: true });
});

app.get("/api/health/data", (_req, res) => {
  res.json({ host: maskedDatabaseHost(), counts: dataCounts() });
});

app.get("/api/directory", (req, res) => {
  res.json(listDirectory(req.query.kind || null));
});

app.get("/api/parties", (req, res) => {
  try {
    res.json(listPartyRecords(req.query.kind));
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post("/api/parties/:kind", (req, res) => {
  try {
    res.status(201).json(savePartyRecord(req.params.kind, req.body || {}));
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.get("/api/parties/:id", async (req, res) => {
  try {
    await refreshInsuranceDetails(req.params.id);
    res.json(getPartyRecord(req.params.id));
  } catch (err) {
    res.status(404).json({ error: err.message });
  }
});

app.patch("/api/parties/:id", (req, res) => {
  try {
    const existing = getPartyRecord(req.params.id);
    res.json(savePartyRecord(existing.kind, { ...req.body, id: existing.id }));
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.get("/api/companies-house/:number", async (req, res) => {
  try {
    res.json(await lookupCompany(req.params.number));
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.put("/api/parties/:id/details", (req, res) => {
  try {
    res.json(savePartyDetails(req.params.id, req.body || {}));
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post("/api/parties/:id/registry", async (req, res) => {
  try {
    res.json(await refreshPartyRegistry(req.params.id));
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post("/api/parties/:id/files", upload.single("file"), async (req, res) => {
  try {
    res.status(201).json(await savePartyUpload(req.params.id, req.body?.requirementKey, req.file));
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.delete("/api/parties/:id", (req, res) => {
  try {
    deletePartyRecord(req.params.id);
    res.status(204).end();
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.delete("/api/parties/:id/files/:fileId", async (req, res) => {
  try {
    res.json(await deletePartyUpload(req.params.id, req.params.fileId));
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.get("/api/parties/:id/submitted/:fileId", async (req, res) => {
  try {
    const file = readClientSubmittedFile(req.params.id, req.params.fileId);
    if (!file) return res.status(404).json({ error: "File not found" });
    const bytes = readBytes(file.storage_ref);
    const type = storedMime(file.storage_ref, file.mime || "application/octet-stream");
    const filename = file.original_name || "file";
    if (await sendShape(req, res, bytes, filename)) return;
    sendStoredBytes(res, bytes, { contentType: type, filename });
  } catch (err) {
    if (!res.headersSent) res.status(400).json({ error: "File could not be opened" });
  }
});

app.get("/api/parties/:id/files/:fileId", async (req, res) => {
  try {
    const file = readPartyFile(req.params.id, req.params.fileId);
    if (!file) return res.status(404).json({ error: "File not found" });
    let bytes = readBytes(file.storage_ref);
    if (file.source === "companies_house") {
      try {
        bytes = await firstPagePdf(bytes);
      } catch {
        /* A filing that cannot be trimmed is still the stored certificate. */
      }
    }
    const type = storedMime(file.storage_ref, file.mime || "application/octet-stream");
    const filename = file.original_name || "file";
    if (await sendShape(req, res, bytes, filename)) return;
    sendStoredBytes(res, bytes, {
      contentType: type,
      filename,
    });
  } catch (err) {
    if (!res.headersSent) res.status(400).json({ error: "File could not be opened" });
  }
});

app.delete("/api/parties/:id/signature", (req, res) => {
  try {
    const row = clearPartySignature(req.params.id);
    res.json(row.kind === "broker" ? serializeParty(row) : getPartyRecord(row.id));
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.put("/api/parties/:id/signature", (req, res) => {
  try {
    const row = savePartySignature(req.params.id, req.body || {});
    res.json(row.kind === "broker" ? serializeParty(row) : getPartyRecord(row.id));
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.get("/api/parties/:id/signature", (req, res) => {
  const bytes = readPartySignature(req.params.id);
  if (!bytes) return res.status(404).json({ error: "No signature saved" });
  sendStoredBytes(res, bytes, { contentType: "image/png", filename: "signature.png" });
});

app.get("/api/parties/:id/chain-map", async (req, res) => {
  try {
    const bytes = await buildContractorChainMapPdf(req.params.id);
    if (await sendShape(req, res, bytes, "chain-map.pdf")) return;
    sendStoredBytes(res, bytes, { contentType: "application/pdf", filename: "chain-map.pdf" });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post("/api/envelopes/:id/dd/checks", (req, res) => {
  try {
    const envelope = db.prepare("SELECT * FROM envelopes WHERE id = ?").get(req.params.id);
    if (!envelope) return res.status(404).json({ error: "Not found" });
    assertDdEditable(envelope);
    saveDocChecks(req.params.id, req.body?.checks || [], req.user?.name || req.user?.email || "");
    res.json(getEnvelopeBundle(req.params.id));
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.get("/api/compliance", (_req, res) => {
  res.json(publicCompliance(findComplianceCompany()));
});

app.post("/api/compliance", (req, res) => {
  try {
    res.status(201).json(createComplianceCompany(req.body || {}));
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.put("/api/compliance", (req, res) => {
  try {
    res.json(saveComplianceCompany(req.body || {}));
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.delete("/api/compliance", (_req, res) => {
  try {
    deleteComplianceCompany();
    res.status(204).end();
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post("/api/compliance/mail/test", async (req, res) => {
  try {
    const result = await verifySmtp(getComplianceCompany(), req.body || {});
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post("/api/entities/:id/signatory", (req, res) => {
  try {
    res.status(201).json(saveBrokerSignatory(req.params.id, req.body || {}));
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.get("/api/library", (_req, res) => {
  res.json(listLibrary());
});

app.delete("/api/library/:id", (req, res) => {
  try {
    deleteLibraryTemplate(req.params.id);
    res.status(204).end();
  } catch (err) {
    res.status(404).json({ error: err.message });
  }
});

app.post("/api/library", (req, res) => {
  try {
    res.status(201).json(saveLibraryTemplate(req.body || {}));
  } catch (err) {
    res.status(400).json({ error: err.message || "Could not save the library template" });
  }
});

app.get("/api/bootstrap", (req, res) => {
  const entities = db
    .prepare("SELECT * FROM entities WHERE is_active = 1 ORDER BY display_name")
    .all()
    .map(serializeEntity);
  const masterTemplate = getMasterTemplate();
  const templates = db
    .prepare("SELECT * FROM templates WHERE is_active = 1 ORDER BY is_master DESC, name")
    .all();
  const users = db.prepare("SELECT id, email, name, role FROM users WHERE is_active = 1").all();
  const appendices = listAppendices().map((a) => ({
    id: a.id,
    entity_id: a.entity_id,
    industry: a.industry,
    name: a.name,
    description: a.description,
    is_active: a.is_active,
  }));
  const assets = db
    .prepare("SELECT id, entity_id, kind, name, mime, page_size, is_active FROM entity_assets WHERE is_active = 1 ORDER BY kind, name")
    .all();
  const industries = [
    ...new Set(appendices.map((a) => a.industry).filter(Boolean)),
  ].sort();
  res.json({
    entities,
    masterTemplate,
    templates,
    users,
    appendices,
    assets,
    industries,
    baseUrl: publicBase(req),
  });
});

app.get("/api/brand-pack", (req, res) => {
  const entityId = req.query.entityId;
  const industry = req.query.industry || null;
  const appendixIds = String(req.query.appendixIds || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (!entityId) {
    return res.status(400).json({ error: "entityId required" });
  }
  const pack = resolveBrandPack(entityId, {
    industry,
    appendixIds: appendixIds.length ? appendixIds : [],
  });
  const available = industry ? listAppendices({ industry, entityId }) : [];
  res.json({
    industry: pack.industry,
    front: pack.front
      ? { id: pack.front.id, name: pack.front.name, kind: pack.front.kind }
      : null,
    back: pack.back
      ? { id: pack.back.id, name: pack.back.name, kind: pack.back.kind }
      : null,
    logo: pack.logo
      ? { id: pack.logo.id, name: pack.logo.name, kind: pack.logo.kind }
      : null,
    appendices: pack.appendices.map((a) => ({
      id: a.id,
      name: a.name,
      industry: a.industry,
      description: a.description,
    })),
    availableAppendices: available.map((a) => ({
      id: a.id,
      name: a.name,
      industry: a.industry,
      description: a.description,
    })),
  });
});

app.get("/api/entities", (_req, res) => {
  const logoByEntity = new Map();
  for (const asset of db
    .prepare(
      `SELECT entity_id, id FROM entity_assets
       WHERE kind = 'logo' AND is_active = 1
       ORDER BY created_at DESC`
    )
    .all()) {
    if (!logoByEntity.has(asset.entity_id)) logoByEntity.set(asset.entity_id, asset.id);
  }
  res.json(
    db
      .prepare("SELECT * FROM entities WHERE is_active = 1 ORDER BY display_name")
      .all()
      .map((row) => ({ ...serializeEntity(row), logo_id: logoByEntity.get(row.id) || null }))
  );
});

app.get("/api/entities/:id", (req, res) => {
  const row = db.prepare("SELECT * FROM entities WHERE id = ? AND is_active = 1").get(req.params.id);
  const entity = serializeEntity(row);
  if (!entity) return res.status(404).json({ error: "Not found" });
  const assets = db
    .prepare(
      "SELECT * FROM entity_assets WHERE entity_id = ? ORDER BY kind, created_at DESC"
    )
    .all(entity.id);
  const pack = resolveBrandPack(entity.id, { industry: null });
  const signatureAsset = db
    .prepare(
      `SELECT id, name, mime, kind FROM entity_assets
       WHERE entity_id = ? AND kind = 'email_header' AND is_active = 1
       ORDER BY created_at DESC LIMIT 1`
    )
    .get(entity.id);
  if (!entity.domain_verify_token) ensureVerifyToken(entity.id);
  const fresh = db.prepare("SELECT * FROM entities WHERE id = ?").get(entity.id);
  res.json({
    ...serializeEntity(fresh),
    assets,
    signature_asset: signatureAsset || null,
    active_pack: {
      front: pack.front,
      back: pack.back,
      logo: pack.logo,
    },
    verify_email: latestVerifyEmail(entity.id) || null,
  });
});

app.post("/api/entities", (req, res) => {
  try {
    const body = req.body || {};
    const required = [
      "slug",
      "legal_name",
      "company_number",
      "registered_office",
      "display_name",
    ];
    for (const key of required) {
      if (!body[key]) return res.status(400).json({ error: `${key} required` });
    }
    if (db.prepare("SELECT id FROM entities WHERE slug = ?").get(body.slug)) {
      return res.status(400).json({ error: "slug already exists" });
    }
    const id = newId();
    const signature = normalizeGmailSignature(
      body.email_signature_html || `<p>Kind regards,<br/>${body.display_name}</p>`,
      body.email_signature_text || `Kind regards,\n${body.display_name}`
    );
    db.prepare(
      `INSERT INTO entities (
        id, slug, legal_name, company_number, vat_number, registered_office,
        display_name, brand_json, sending_domain, from_address, reply_to,
        email_signature_html, email_signature_text, intro_email_text, domain_verified, is_active, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`
    ).run(
      id,
      body.slug,
      body.legal_name,
      body.company_number,
      body.vat_number || null,
      body.registered_office,
      body.display_name,
      JSON.stringify(
        body.brand || {
          primary: "#0074ff",
          secondary: "#101828",
          logo_asset_id: null,
          font: "Manrope",
        }
      ),
      body.sending_domain || "",
      body.from_address || "",
      body.reply_to || null,
      signature.html,
      signature.text,
      body.intro_email_text || "",
      0,
      now()
    );
    const user = db.prepare("SELECT id FROM users WHERE role = 'admin' LIMIT 1").get();
    if (user) {
      db.prepare(
        "INSERT OR IGNORE INTO user_entity_access (user_id, entity_id) VALUES (?, ?)"
      ).run(user.id, id);
      seedDefaultEmailTemplates(id, user.id);
    }
    res.status(201).json(
      serializeEntity(db.prepare("SELECT * FROM entities WHERE id = ?").get(id))
    );
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.patch("/api/entities/:id", (req, res) => {
  const entity = db
    .prepare("SELECT * FROM entities WHERE id = ? AND is_active = 1")
    .get(req.params.id);
  if (!entity) return res.status(404).json({ error: "Not found" });
  const body = req.body || {};
  const brand = {
    ...parseJson(entity.brand_json, {}),
    ...(body.brand || {}),
  };
  const signature = normalizeGmailSignature(
    body.email_signature_html ?? entity.email_signature_html,
    body.email_signature_text ?? entity.email_signature_text
  );
  db.prepare(
    `UPDATE entities SET
      legal_name = ?,
      company_number = ?,
      vat_number = ?,
      registered_office = ?,
      display_name = ?,
      brand_json = ?,
      sending_domain = ?,
      from_address = ?,
      reply_to = ?,
      email_signature_html = ?,
      email_signature_text = ?,
      intro_email_text = ?,
      smtp_host = ?,
      smtp_port = ?,
      smtp_user = ?,
      smtp_pass = ?,
      smtp_provider = ?
     WHERE id = ?`
  ).run(
    body.legal_name ?? entity.legal_name,
    body.company_number ?? entity.company_number,
    body.vat_number ?? entity.vat_number,
    body.registered_office ?? entity.registered_office,
    body.display_name ?? entity.display_name,
    JSON.stringify(brand),
    body.sending_domain ?? entity.sending_domain,
    body.from_address ?? entity.from_address,
    body.reply_to ?? entity.reply_to,
    signature.html,
    signature.text,
    body.intro_email_text !== undefined ? body.intro_email_text : entity.intro_email_text,
    body.smtp_host !== undefined ? body.smtp_host : entity.smtp_host,
    body.smtp_port !== undefined && body.smtp_port !== ""
      ? Number(body.smtp_port)
      : entity.smtp_port,
    body.smtp_user !== undefined ? body.smtp_user : entity.smtp_user,
    body.smtp_clear
      ? null
      : String(body.smtp_pass || "").trim()
        ? String(body.smtp_pass).trim()
        : entity.smtp_pass,
    body.smtp_provider !== undefined ? body.smtp_provider : entity.smtp_provider,
    entity.id
  );
  const next = db.prepare("SELECT * FROM entities WHERE id = ?").get(entity.id);
  if (
    String(next.sending_domain || "").toLowerCase() !==
      String(entity.sending_domain || "").toLowerCase() ||
    String(next.from_address || "").toLowerCase() !==
      String(entity.from_address || "").toLowerCase()
  ) {
    clearVerification(entity.id);
  }
  res.json(serializeEntity(db.prepare("SELECT * FROM entities WHERE id = ?").get(entity.id)));
});

app.post("/api/ingest-image", async (req, res) => {
  try {
    const dataUrl = await fetchRemoteImageDataUrl(req.body?.url);
    res.json({ dataUrl });
  } catch (err) {
    res.status(400).json({ error: err.message || "Could not fetch image" });
  }
});

app.delete("/api/entities/:id", (req, res) => {
  const entity = db.prepare("SELECT * FROM entities WHERE id = ?").get(req.params.id);
  if (!entity || !entity.is_active) {
    return res.status(404).json({ error: "Not found" });
  }
  db.prepare("UPDATE entities SET is_active = 0 WHERE id = ?").run(entity.id);
  res.status(204).end();
});

app.post("/api/entities/:id/verify/dns", async (req, res) => {
  try {
    res.json(await verifyDns(req.params.id));
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post("/api/entities/:id/verify/email", async (req, res) => {
  try {
    const sent = await sendVerifyCode(req.params.id);
    res.json({
      ...sent,
      verify_email: latestVerifyEmail(req.params.id),
    });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post("/api/entities/:id/verify/code", (req, res) => {
  try {
    res.json(confirmVerifyCode(req.params.id, req.body?.code));
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post("/api/entities/:id/mail/test", async (req, res) => {
  const entity = db
    .prepare("SELECT * FROM entities WHERE id = ? AND is_active = 1")
    .get(req.params.id);
  if (!entity) return res.status(404).json({ error: "Not found" });
  try {
    res.json(await verifySmtp(entity, req.body || {}));
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post("/api/entities/:id/mail/test-send", async (req, res) => {
  const entity = db
    .prepare("SELECT * FROM entities WHERE id = ? AND is_active = 1")
    .get(req.params.id);
  if (!entity) return res.status(404).json({ error: "Not found" });
  try {
    const merged = mergeSmtp(entity, req.body || {});
    const to = merged.from_address || entity.from_address;
    const delivery = await deliverMail({
      entity: merged,
      to,
      subject: `Attest mail test for ${entity.display_name}`,
      text: "This is a test from Attest. If you received it, this company can send from this mailbox.",
      html: "<p>This is a test from Attest. If you received it, this company can send from this mailbox.</p>",
      allowOutlook: false,
    });
    res.json({ sent: true, to, via: delivery.via });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post("/api/entities/:id/mail/disconnect", (req, res) => {
  const entity = db
    .prepare("SELECT * FROM entities WHERE id = ? AND is_active = 1")
    .get(req.params.id);
  if (!entity) return res.status(404).json({ error: "Not found" });
  db.prepare("UPDATE entities SET smtp_pass = NULL WHERE id = ?").run(entity.id);
  res.json(serializeEntity(db.prepare("SELECT * FROM entities WHERE id = ?").get(entity.id)));
});

app.post("/api/entities/:id/assets", upload.single("file"), (req, res) => {
  try {
    const entity = db.prepare("SELECT * FROM entities WHERE id = ?").get(req.params.id);
    if (!entity) return res.status(404).json({ error: "Not found" });
    const kind = req.body.kind;
    if (!["front_cover", "back_cover", "logo", "email_header"].includes(kind)) {
      return res.status(400).json({ error: "Invalid asset kind" });
    }
    if (!req.file) return res.status(400).json({ error: "File required" });
    const stored = writeBytes(
      "assets",
      `${entity.id}-${kind}-${Date.now()}-${req.file.originalname}`,
      req.file.buffer
    );
    // deactivate previous active of same kind so new one becomes the auto-applied default
    db.prepare(
      "UPDATE entity_assets SET is_active = 0 WHERE entity_id = ? AND kind = ?"
    ).run(entity.id, kind);
    const id = newId();
    db.prepare(
      `INSERT INTO entity_assets (
        id, entity_id, kind, name, storage_ref, mime, page_size, is_active, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)`
    ).run(
      id,
      entity.id,
      kind,
      req.body.name || req.file.originalname,
      stored.storageRef,
      assetMime(req.file),
      req.body.page_size || "A4",
      now()
    );
    if (kind === "logo") {
      const brand = parseJson(entity.brand_json, {});
      brand.logo_asset_id = id;
      db.prepare("UPDATE entities SET brand_json = ? WHERE id = ?").run(
        JSON.stringify(brand),
        entity.id
      );
    }
    res.status(201).json(db.prepare("SELECT * FROM entity_assets WHERE id = ?").get(id));
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.delete("/api/entities/:id/assets/:assetId", (req, res) => {
  const asset = db
    .prepare("SELECT * FROM entity_assets WHERE id = ? AND entity_id = ?")
    .get(req.params.assetId, req.params.id);
  if (!asset || !asset.is_active) {
    return res.status(404).json({ error: "Not found" });
  }
  db.prepare("UPDATE entity_assets SET is_active = 0 WHERE id = ?").run(asset.id);
  if (asset.kind === "logo") {
    const entity = db.prepare("SELECT * FROM entities WHERE id = ?").get(asset.entity_id);
    const brand = parseJson(entity?.brand_json, {});
    if (brand.logo_asset_id === asset.id) {
      brand.logo_asset_id = null;
      db.prepare("UPDATE entities SET brand_json = ? WHERE id = ?").run(
        JSON.stringify(brand),
        asset.entity_id
      );
    }
  }
  res.status(204).end();
});

app.get("/api/entities/:id/assets/:assetId/file", async (req, res) => {
  const asset = db
    .prepare("SELECT * FROM entity_assets WHERE id = ? AND entity_id = ?")
    .get(req.params.assetId, req.params.id);
  if (!asset) return res.status(404).json({ error: "Not found" });
  const bytes = readBytes(asset.storage_ref);
  const filename = asset.name || "file";
  if (await sendShape(req, res, bytes, filename)) return;
  sendStoredBytes(res, bytes, {
    contentType: storedMime(asset.storage_ref),
    filename,
  });
});

app.get("/api/templates", (_req, res) => {
  const templates = db
    .prepare("SELECT * FROM templates ORDER BY is_master DESC, created_at DESC")
    .all();
  res.json(
    templates.map((t) => ({
      ...t,
      is_master: Boolean(t.is_master),
      roles: db
        .prepare("SELECT * FROM template_roles WHERE template_id = ? ORDER BY signing_order")
        .all(t.id),
      fields: db.prepare("SELECT * FROM template_fields WHERE template_id = ?").all(t.id),
    }))
  );
});

app.get("/api/templates/master", (_req, res) => {
  const t = getMasterTemplate();
  if (!t) return res.json(null);
  const roles = db
    .prepare("SELECT * FROM template_roles WHERE template_id = ? ORDER BY signing_order")
    .all(t.id);
  const fields = db.prepare("SELECT * FROM template_fields WHERE template_id = ?").all(t.id);
  res.json({ ...t, is_master: true, roles, fields, file_name: fileNameFromRef(t.source_url) });
});

app.patch("/api/templates/master", (req, res) => {
  const t = getMasterTemplate();
  if (!t) return res.status(404).json({ error: "Master contract not found" });
  const body = req.body || {};
  db.prepare(
    `UPDATE templates SET
      name = ?,
      description = ?
     WHERE id = ?`
  ).run(body.name ?? t.name, body.description ?? t.description, t.id);
  res.json(db.prepare("SELECT * FROM templates WHERE id = ?").get(t.id));
});

app.post("/api/templates/master/file", upload.single("file"), async (req, res) => {
  try {
    let t = getMasterTemplate({ includeInactive: true });
    if (!req.file) return res.status(400).json({ error: "PDF file required" });
    const stored = writeBytes(
      "uploads",
      `master-${Date.now()}-${req.file.originalname}`,
      req.file.buffer
    );
    if (!t) {
      const id = newId();
      db.prepare(
        `INSERT INTO templates (
          id, entity_id, name, source_url, default_front_cover, default_back_cover,
          is_active, created_at, industry, description, is_master
        ) VALUES (?, NULL, ?, ?, NULL, NULL, 1, ?, NULL, ?, 1)`
      ).run(
        id,
        req.body.name || "Master Services Agreement",
        `local://${stored.storageRef}`,
        now(),
        req.body.description || "Core three-party agreement included on every contract"
      );
      // roles added lazily if missing — seed helper not imported; create minimal roles
      const roleDefs = [
        ["supplier", "Contractor", 1, 1],
        ["spv", "Supplier (SPV)", 2, 1],
        ["agency", "Broker", 3, 0],
        ["company", "Client", 4, 1],
      ];
      const roleIds = {};
      for (const [key, label, order, evidence] of roleDefs) {
        const rid = newId();
        roleIds[key] = rid;
        db.prepare(
          `INSERT INTO template_roles (
            id, template_id, role_key, label, signing_order, evidence_required
          ) VALUES (?, ?, ?, ?, ?, ?)`
        ).run(rid, id, key, label, order, evidence);
      }
      ensureSigningEvidence();
      await applyMasterPdfFields(id, req.file.buffer, { isNew: true });
      t = db.prepare("SELECT * FROM templates WHERE id = ?").get(id);
    } else {
      db.prepare(
        "UPDATE templates SET source_url = ?, name = COALESCE(?, name), is_active = 1, is_master = 1 WHERE id = ?"
      ).run(`local://${stored.storageRef}`, req.body.name || null, t.id);
      await applyMasterPdfFields(t.id, req.file.buffer, { isNew: false });
      t = db.prepare("SELECT * FROM templates WHERE id = ?").get(t.id);
    }
    const roles = db
      .prepare("SELECT * FROM template_roles WHERE template_id = ? ORDER BY signing_order")
      .all(t.id);
    const fields = db.prepare("SELECT * FROM template_fields WHERE template_id = ?").all(t.id);
    res.json({ ...t, is_master: true, roles, fields, file_name: fileNameFromRef(t.source_url) });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.get("/api/templates/master/file", async (req, res) => {
  const t = getMasterTemplate();
  if (!t) return res.status(404).json({ error: "Master contract not found" });
  try {
    await sendStoredPdf(req, res, t.source_url, fileNameFromRef(t.source_url));
  } catch (err) {
    res.status(404).json({ error: err.message });
  }
});

app.delete("/api/templates/master", (_req, res) => {
  const t = getMasterTemplate();
  if (!t) return res.status(404).json({ error: "Master contract not found" });
  db.prepare("UPDATE templates SET is_active = 0 WHERE id = ?").run(t.id);
  res.status(204).end();
});

app.get("/api/templates/:id", (req, res) => {
  const t = db.prepare("SELECT * FROM templates WHERE id = ?").get(req.params.id);
  if (!t) return res.status(404).json({ error: "Not found" });
  const roles = db
    .prepare("SELECT * FROM template_roles WHERE template_id = ? ORDER BY signing_order")
    .all(t.id)
    .map((role) => ({
      ...role,
      evidence_required: Boolean(role.evidence_required),
      evidence_requirements: db
        .prepare("SELECT * FROM evidence_requirements WHERE role_id = ?")
        .all(role.id)
        .map((r) => ({ ...r, accepted_mimes: JSON.parse(r.accepted_mimes || "[]") })),
    }));
  const fields = db.prepare("SELECT * FROM template_fields WHERE template_id = ?").all(t.id);
  const versions = db
    .prepare(
      "SELECT * FROM template_versions WHERE template_id = ? ORDER BY version_no DESC"
    )
    .all(t.id);
  res.json({ ...t, is_master: Boolean(t.is_master), roles, fields, versions });
});

app.get("/api/brokers/:entityId/contracts", (req, res) => {
  try {
    res.json(brokerContracts(req.params.entityId));
  } catch (err) {
    res.status(404).json({ error: err.message });
  }
});

app.post("/api/brokers/:entityId/contracts/:type/file", upload.single("file"), async (req, res) => {
  try {
    res.json(
      await saveBrokerMaster(req.params.entityId, req.params.type, req.file, {
        name: req.body?.name,
        description: req.body?.description,
      })
    );
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.patch("/api/brokers/:entityId/contracts/:type", (req, res) => {
  try {
    res.json(updateBrokerMaster(req.params.entityId, req.params.type, req.body || {}));
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.get("/api/brokers/:entityId/contracts/:type/file", async (req, res) => {
  try {
    const template = brokerContracts(req.params.entityId).masters[req.params.type];
    if (!template) return res.status(404).json({ error: "No contract uploaded" });
    const row = db.prepare("SELECT source_url FROM templates WHERE id = ?").get(template.id);
    await sendStoredPdf(req, res, row.source_url, template.file_name.replace(/\.docx$/i, ".pdf"));
  } catch (err) {
    res.status(404).json({ error: err.message });
  }
});

app.delete("/api/brokers/:entityId/contracts/:type", (req, res) => {
  try {
    deleteBrokerMaster(req.params.entityId, req.params.type);
    res.status(204).end();
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post("/api/brokers/:entityId/packs/:type/file", upload.single("file"), async (req, res) => {
  try {
    res.json(await savePackTemplate(req.params.entityId, req.params.type, req.file));
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.get("/api/brokers/:entityId/packs/:type/file", async (req, res) => {
  const pack = packTemplateFor(req.params.entityId, req.params.type);
  if (!pack?.preview_ref) return res.status(404).json({ error: "No due diligence pack uploaded" });
  await sendStoredPdf(req, res, pack.preview_ref, String(pack.file_name || "Due diligence pack.docx").replace(/\.docx$/i, ".pdf"));
});

app.delete("/api/brokers/:entityId/packs/:type", (req, res) => {
  deletePackTemplate(req.params.entityId, req.params.type);
  res.status(204).end();
});

app.post("/api/brokers/:entityId/covers/:document/:type/:side", upload.single("file"), async (req, res) => {
  try {
    const entity = db.prepare("SELECT id FROM entities WHERE id = ?").get(req.params.entityId);
    if (!entity) return res.status(404).json({ error: "Broker not found" });
    res.json(await saveDocumentCover(req.params.entityId, req.params.document, req.params.type, req.params.side, req.file));
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.get("/api/brokers/:entityId/covers/:document/:type/:side/file", async (req, res) => {
  const cover = coverRow(req.params.entityId, req.params.document, req.params.type, req.params.side);
  if (!cover?.preview_ref) return res.status(404).json({ error: "No cover uploaded" });
  await sendStoredPdf(req, res, cover.preview_ref, String(cover.file_name || "Cover.docx").replace(/\.docx$/i, ".pdf"));
});

app.delete("/api/brokers/:entityId/covers/:document/:type/:side", (req, res) => {
  try {
    deleteDocumentCover(req.params.entityId, req.params.document, req.params.type, req.params.side);
    res.status(204).end();
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.put("/api/envelopes/:id/pack", (req, res) => {
  try {
    res.json(saveWordPack(req.params.id, req.body || {}));
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post("/api/envelopes/:id/pack/files", upload.single("file"), (req, res) => {
  try {
    res.status(201).json(saveWordPackFile(req.params.id, req.body?.key, req.file));
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.delete("/api/envelopes/:id/pack/files/:fileId", (req, res) => {
  try {
    res.json(removeWordPackFile(req.params.id, req.params.fileId));
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.get("/api/envelopes/:id/chain-map", async (req, res) => {
  try {
    const bytes = await buildChainMapPdf(req.params.id);
    if (await sendShape(req, res, bytes, "chain-map.pdf")) return;
    sendStoredBytes(res, bytes, { contentType: "application/pdf", filename: "chain-map.pdf" });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.get("/api/envelopes/:id/pack/files/:fileId", async (req, res) => {
  const file = readWordPackFile(req.params.id, req.params.fileId);
  if (!file) return res.status(404).json({ error: "File not found" });
  const bytes = readBytes(file.storage_ref);
  const filename = file.original_name || "file";
  if (await sendShape(req, res, bytes, filename)) return;
  sendStoredBytes(res, bytes, {
    contentType: storedMime(file.storage_ref),
    filename,
  });
});

app.post("/api/brokers/:entityId/schedules", upload.single("file"), async (req, res) => {
  try {
    res.status(201).json(
      await addSchedule(
        req.params.entityId,
        { name: req.body?.name, description: req.body?.description, types: req.body?.types },
        req.file
      )
    );
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.get("/api/appendices", (req, res) => {
  const industry = req.query.industry || null;
  res.json(
    listAppendices({ industry: industry || undefined }).map((row) => {
      const fields = listAppendixFields(row.id);
      return {
        ...row,
        fields,
        needs_signing: fields.length > 0,
        file_name: fileNameFromRef(row.storage_ref),
      };
    })
  );
});

app.patch("/api/appendices/:id", (req, res) => {
  const row = db.prepare("SELECT * FROM appendices WHERE id = ?").get(req.params.id);
  if (!row) return res.status(404).json({ error: "Not found" });
  const body = req.body || {};
  const name = body.name === undefined ? row.name : String(body.name).trim();
  if (!name) return res.status(400).json({ error: "Give the schedule a name" });
  let contractTypes = row.contract_types;
  try {
    if (body.types !== undefined) contractTypes = storedScheduleTypes(body.types);
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
  db.prepare(
    `UPDATE appendices SET
      name = ?,
      description = ?,
      contract_types = ?,
      is_active = ?
     WHERE id = ?`
  ).run(
    name,
    body.description ?? row.description,
    contractTypes,
    body.is_active === undefined ? row.is_active : body.is_active ? 1 : 0,
    row.id
  );
  res.json(db.prepare("SELECT * FROM appendices WHERE id = ?").get(row.id));
});

app.post("/api/appendices/:id/file", upload.single("file"), async (req, res) => {
  try {
    const row = db.prepare("SELECT * FROM appendices WHERE id = ?").get(req.params.id);
    if (!row) return res.status(404).json({ error: "Not found" });
    if (!req.file) return res.status(400).json({ error: "PDF file required" });
    const stored = writeBytes(
      "uploads",
      `appendix-${row.industry}-${Date.now()}-${req.file.originalname}`,
      req.file.buffer
    );
    db.prepare("UPDATE appendices SET storage_ref = ? WHERE id = ?").run(
      stored.storageRef,
      row.id
    );
    await applyAppendixPdfFields(row.id, req.file.buffer);
    const updated = db.prepare("SELECT * FROM appendices WHERE id = ?").get(row.id);
    const fields = listAppendixFields(row.id);
    res.json({ ...updated, fields, needs_signing: fields.length > 0 });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.get("/api/appendices/:id/file", async (req, res) => {
  const row = db.prepare("SELECT * FROM appendices WHERE id = ? AND is_active = 1").get(req.params.id);
  if (!row) return res.status(404).json({ error: "Not found" });
  try {
    await sendStoredPdf(req, res, row.storage_ref, fileNameFromRef(row.storage_ref));
  } catch (err) {
    res.status(404).json({ error: err.message });
  }
});

app.delete("/api/appendices/:id", (req, res) => {
  const row = db.prepare("SELECT * FROM appendices WHERE id = ? AND is_active = 1").get(req.params.id);
  if (!row) return res.status(404).json({ error: "Not found" });
  db.prepare("UPDATE appendices SET is_active = 0 WHERE id = ?").run(row.id);
  res.status(204).end();
});

function envelopeNextStep(envelope, parties) {
  if (envelope.status === "completed") return "Completed";
  const client = parties.find((party) => party.role_key === "company");
  if (envelope.status === "in_progress") {
    if (client && client.status !== "completed") return "Waiting for the client to sign";
    return "Waiting to finish";
  }
  if (!envelope.dd_compiled_at) return "Due diligence pack still open";
  if (!envelope.dd_validated_at) return "Waiting for the broker to sign the pack";
  if (envelope.status === "ready") return "Ready to send";
  return "Still being prepared";
}

app.get("/api/envelopes", (_req, res) => {
  const rows = db
    .prepare("SELECT * FROM envelopes ORDER BY created_at DESC")
    .all()
    .map((e) => {
      const entity = db.prepare("SELECT display_name, slug FROM entities WHERE id = ?").get(e.entity_id);
      const parties = db
        .prepare(
          `SELECT p.status, p.role_id, p.company_name, r.role_key
           FROM envelope_parties p
           JOIN template_roles r ON r.id = p.role_id
           WHERE p.envelope_id = ?`
        )
        .all(e.id);
      const contractor = parties.find((party) => party.role_key === "supplier");
      const client = parties.find((party) => party.role_key === "company");
      return {
        ...e,
        contract_type_label: contractTypeLabel(e.contract_type),
        entity,
        party_count: parties.length,
        parties,
        contractor_name: contractor?.company_name || "",
        client_name: client?.company_name || "",
        waiting_on_client: e.status === "in_progress" && Boolean(client) && client.status !== "completed",
        next_step: envelopeNextStep(e, parties),
      };
    });
  res.json(rows);
});

app.get("/api/envelopes/:id", (req, res) => {
  const bundle = getEnvelopeBundle(req.params.id);
  if (!bundle) return res.status(404).json({ error: "Not found" });
  res.json(bundle);
});

function contractFileRefs(id) {
  const refs = [];
  const envelope = db
    .prepare("SELECT dd_storage_ref, dd_signature_ref, baked_clean_ref FROM envelopes WHERE id = ?")
    .get(id);
  for (const key of ["dd_storage_ref", "dd_signature_ref", "baked_clean_ref"]) {
    if (envelope?.[key]) refs.push(envelope[key]);
  }
  for (const table of ["documents", "evidence_files", "word_pack_files", "pack_files"]) {
    for (const row of db.prepare(`SELECT storage_ref FROM ${table} WHERE envelope_id = ?`).all(id)) {
      if (row.storage_ref) refs.push(row.storage_ref);
    }
  }
  for (const row of db.prepare("SELECT signature_asset_ref FROM signatures WHERE envelope_id = ?").all(id)) {
    if (row.signature_asset_ref) refs.push(row.signature_asset_ref);
  }
  return refs;
}

function deleteContract(id) {
  const envelope = db.prepare("SELECT id, status FROM envelopes WHERE id = ?").get(id);
  if (!envelope) {
    const error = new Error("Not found");
    error.status = 404;
    throw error;
  }
  const refs = contractFileRefs(id);
  const partyIds = db
    .prepare("SELECT id FROM envelope_parties WHERE envelope_id = ?")
    .all(id)
    .map((row) => row.id);
  db.prepare("DELETE FROM webhook_deliveries WHERE envelope_id = ?").run(id);
  db.prepare("DELETE FROM events WHERE envelope_id = ?").run(id);
  db.prepare("DELETE FROM outbound_emails WHERE envelope_id = ?").run(id);
  if (partyIds.length) {
    const marks = partyIds.map(() => "?").join(", ");
    db.prepare(`DELETE FROM verification_results WHERE party_id IN (${marks})`).run(...partyIds);
    db.prepare(`DELETE FROM party_access_tokens WHERE party_id IN (${marks})`).run(...partyIds);
  }
  for (const table of [
    "evidence_files",
    "signatures",
    "field_values",
    "documents",
    "word_pack_files",
    "pack_files",
    "company_name_changes",
    "dd_flags",
    "envelope_doc_checks",
    "envelope_pep_checks",
    "envelope_fields",
    "envelope_parties",
  ]) {
    db.prepare(`DELETE FROM ${table} WHERE envelope_id = ?`).run(id);
  }
  db.prepare("DELETE FROM envelopes WHERE id = ?").run(id);
  for (const ref of refs) removeBytes(ref);
}

app.delete("/api/envelopes/:id", (req, res) => {
  try {
    deleteContract(req.params.id);
    res.status(204).end();
  } catch (err) {
    res.status(err.status || 400).json({ error: err.message || "Could not delete this contract" });
  }
});

app.post("/api/envelopes", (req, res) => {
  try {
    let {
      entityId,
      title,
      preparedOn,
      appendixIds = [],
      externalClientRef,
      parties,
      reminderFrequency = "none",
    } = req.body || {};
    const type = contractType(req.body?.contractType);
    const shape = type.shape;
    if (req.body?.libraryId) {
      if ((shape === "four") !== Boolean(req.body.supplier)) {
        return res.status(400).json({
          error: shape === "four" ? "A 4-way contract needs a supplier" : `A ${type.label} contract has no supplier`,
        });
      }
      const built = contractFromLibrary(req.body);
      entityId = built.entityId;
      parties = built.parties;
    }
    const entity = db
      .prepare("SELECT * FROM entities WHERE id = ? AND is_active = 1")
      .get(entityId);
    if (!entity) return res.status(400).json({ error: "Unknown entity" });
    const template = contractTemplateFor(entityId, type.key);
    if (!template) {
      return res.status(400).json({
        error: `Upload a ${type.label} contract for ${entity.display_name} first`,
      });
    }
    if (!preparedOn || !/^\d{4}-\d{2}-\d{2}$/.test(preparedOn)) {
      return res.status(400).json({ error: "preparedOn (YYYY-MM-DD) is required" });
    }
    const engagement = {
      contractor_fee: storedFee(req.body?.contractorFee),
      payment_models: storedPaymentModels(req.body?.paymentModels),
    };
    const missingTerms = missingEngagement(engagement, template);
    if (missingTerms.length) return res.status(400).json({ error: `Enter ${missingTerms.join(" and ")}` });
    const selectedIndustry = null;
    const selectedAppendices = schedulesForContract(entityId, type.key, appendixIds);
    const requestedAppendixIds = selectedAppendices.map((a) => a.id);
    const brand = resolveBrandPack(entityId, {
      industry: selectedIndustry,
      appendixIds: requestedAppendixIds,
    });
    const wanted = SIGN_ORDER.filter((key) => shape === "four" || key !== "spv");
    const roles = db
      .prepare("SELECT * FROM template_roles WHERE template_id = ? ORDER BY signing_order")
      .all(template.id);
    const roleByKey = Object.fromEntries(roles.map((role) => [role.role_key, role]));
    for (const key of wanted) {
      if (!roleByKey[key]) {
        return res.status(400).json({ error: `Master contract is missing the ${key} role` });
      }
    }
    if (!Array.isArray(parties) || parties.length !== wanted.length) {
      return res.status(400).json({
        error:
          shape === "four"
            ? "A 4-way contract needs the contractor, supplier, broker and client"
            : "A 3-way contract needs the contractor, broker and client",
      });
    }

    const user = db.prepare("SELECT id FROM users WHERE role = 'admin' LIMIT 1").get();
    const envelopeId = newId();
    db.prepare(
      `INSERT INTO envelopes (
        id, entity_id, template_id, status, signing_mode, reminder_frequency, max_auto_reminders,
        external_client_ref, title, prepared_on, industry, front_cover_id, back_cover_id,
        logo_asset_id, appendix_ids_json, created_by, created_at, party_shape, contract_type, is_sample,
        contractor_fee, payment_models
      ) VALUES (?, ?, ?, 'draft', 'sequential', ?, 5, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      envelopeId,
      entityId,
      template.id,
      reminderFrequency,
      externalClientRef || null,
      title || template.name,
      preparedOn,
      selectedIndustry,
      brand.front?.id || null,
      brand.back?.id || null,
      brand.logo?.id || null,
      JSON.stringify(selectedAppendices.map((a) => a.id)),
      user?.id || null,
      now(),
      shape,
      type.key,
      parties.some((party) => party.is_sample) ? 1 : 0,
      engagement.contractor_fee,
      engagement.payment_models
    );

    wanted.forEach((key, index) => {
      const role = roleByKey[key];
      const incoming = parties.find((p) => p.roleKey === role.role_key);
      if (!incoming?.signer_name || !incoming?.signer_email || !incoming?.company_name) {
        throw new Error(`Missing party details for ${role.label || role.role_key}`);
      }
      if (!["director", "authorised_signatory"].includes(incoming.signer_role)) {
        throw new Error(
          `${role.label || role.role_key} needs a role: director, or authorised signatory`
        );
      }
      db.prepare(
        `INSERT INTO envelope_parties (
          id, envelope_id, role_id, company_name, company_number, registered_office, directory_party_id,
          signer_name, signer_email, signer_role,
          status, order_index, is_sample
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)`
      ).run(
        newId(),
        envelopeId,
        role.id,
        incoming.company_name,
        incoming.company_number || "",
        incoming.registered_office || "",
        incoming.directory_party_id || null,
        incoming.signer_name,
        incoming.signer_email,
        incoming.signer_role,
        index + 1,
        incoming.is_sample ? 1 : 0
      );
    });

    appendEvent({
      envelopeId,
      actor: user ? `staff:${user.id}` : "staff",
      eventType: "envelope_created",
      metadata: {
        template_id: template.id,
        title: title || template.name,
        prepared_on: preparedOn,
        industry: selectedIndustry,
        auto_front_cover_id: brand.front?.id || null,
        auto_back_cover_id: brand.back?.id || null,
        auto_logo_asset_id: brand.logo?.id || null,
        appendix_ids: selectedAppendices.map((a) => a.id),
        party_shape: shape,
        contract_type: type.key,
      },
    });

    res.status(201).json(getEnvelopeBundle(envelopeId));
  } catch (err) {
    res.status(400).json({ error: err.message || "Create failed" });
  }
});

/** The contractor fee and payment models a Word contract prints; a contract already baked is baked again. */
app.patch("/api/envelopes/:id/engagement", async (req, res) => {
  try {
    const envelope = db.prepare("SELECT * FROM envelopes WHERE id = ?").get(req.params.id);
    if (!envelope) return res.status(404).json({ error: "Not found" });
    if (!["draft", "ready"].includes(envelope.status)) throw new Error("These terms are fixed once the contract is sent");
    const body = req.body || {};
    const paymentModels = body.paymentModels === undefined ? envelope.payment_models : storedPaymentModels(body.paymentModels);
    db.prepare("UPDATE envelopes SET contractor_fee = ?, payment_models = ? WHERE id = ?").run(
      body.contractorFee === undefined ? envelope.contractor_fee : storedFee(body.contractorFee),
      paymentModels,
      envelope.id
    );
    if (paymentModels !== envelope.payment_models) paymentModelsChanged(envelope.id);
    if (envelope.status === "ready") await bakeEnvelope(envelope.id, { actor: "staff" });
    res.json(getEnvelopeBundle(envelope.id));
  } catch (err) {
    res.status(400).json({ error: err.message || "Could not save the terms" });
  }
});

app.post("/api/envelopes/:id/bake", async (req, res) => {
  try {
    await bakeEnvelope(req.params.id, { actor: "staff" });
    res.json(getEnvelopeBundle(req.params.id));
  } catch (err) {
    res.status(400).json({ error: err.message || "Bake failed" });
  }
});

app.post("/api/envelopes/:id/send", async (req, res) => {
  try {
    const baseUrl = publicBase(req);
    assertContractMayBeIssued(req.params.id);
    const gaps = savedSignatureGaps(req.params.id);
    if (gaps.length) throw new Error(gapMessage(gaps));
    const signingDates = signingDatesFor(req.params.id, req.body?.signingDates);
    await bakeForIssue(req.params.id, { actor: "staff", issuedOn: localDay() });
    const result = startSigningInvites(req.params.id, baseUrl, "staff", { signingDates });
    res.json({ ...getEnvelopeBundle(req.params.id), invite: result });
  } catch (err) {
    res.status(400).json({ error: err.message || "Send failed" });
  }
});

app.post("/api/envelopes/:id/remind", (req, res) => {
  try {
    remindClient(req.params.id, { baseUrl: publicBase(req), actor: "staff" });
    res.json(getEnvelopeBundle(req.params.id));
  } catch (err) {
    res.status(400).json({ error: err.message || "Reminder could not be sent" });
  }
});

app.post("/api/envelopes/:id/void", (req, res) => {
  const envelope = db.prepare("SELECT * FROM envelopes WHERE id = ?").get(req.params.id);
  if (!envelope) return res.status(404).json({ error: "Not found" });
  if (["completed", "declined", "voided", "expired"].includes(envelope.status)) {
    return res.status(400).json({ error: "Envelope already terminal" });
  }
  const reason = req.body?.reason || "Voided by staff";
  db.prepare(
    "UPDATE envelopes SET status = 'voided', void_reason = ? WHERE id = ?"
  ).run(reason, envelope.id);
  db.prepare(
    "UPDATE party_access_tokens SET revoked_at = ? WHERE party_id IN (SELECT id FROM envelope_parties WHERE envelope_id = ?) AND revoked_at IS NULL"
  ).run(now(), envelope.id);
  appendEvent({
    envelopeId: envelope.id,
    actor: "staff",
    eventType: "voided",
    metadata: { reason },
  });
  res.json(getEnvelopeBundle(envelope.id));
});

app.get("/api/envelopes/:id/documents/:kind", (req, res) => {
  const doc = db
    .prepare(
      "SELECT * FROM documents WHERE envelope_id = ? AND kind = ? ORDER BY created_at DESC LIMIT 1"
    )
    .get(req.params.id, req.params.kind);
  if (!doc) return res.status(404).json({ error: "Document not found" });
  sendStoredBytes(res, readBytes(doc.storage_ref), {
    contentType: "application/pdf",
    filename: `${req.params.kind}.pdf`,
  });
});

function clientSigningSession(token, rawToken) {
  const party = db.prepare("SELECT * FROM envelope_parties WHERE id = ?").get(token.party_id);
  const envelope = db.prepare("SELECT title, status FROM envelopes WHERE id = ?").get(token.envelope_id);
  const role = db.prepare("SELECT * FROM template_roles WHERE id = ?").get(party.role_id);
  const fields = fieldsForParty(token.envelope_id, party.role_id).map((field) => ({
    id: field.id,
    label: field.label,
    field_type: field.field_type,
    required: field.required,
    jump_page: field.jump_page,
    source_label: field.source_label,
  }));
  const values = db
    .prepare("SELECT field_id, value FROM field_values WHERE envelope_id = ? AND party_id = ?")
    .all(token.envelope_id, party.id);
  const checklist = evidenceChecklist(party.id).map((item) => ({
    id: item.id,
    label: item.label,
    description: item.description,
    satisfied: item.satisfied,
    allow_multiple: item.allow_multiple,
    files: (item.files || []).map((file) => ({ id: file.id, original_name: file.original_name })),
  }));
  const gate = evidenceGateOpen(party.id);
  const actionable = getActionableParty(token.envelope_id);
  return {
    consent_text: CONSENT_TEXT,
    party: {
      signer_name: party.signer_name,
      signer_role: party.signer_role,
      role_label: role.label,
      company_name: party.company_name,
    },
    envelope: { title: envelope?.title || "Contract", status: envelope?.status || "" },
    fields,
    values,
    checklist,
    gate: { ok: gate.ok },
    is_turn: actionable?.id === party.id,
    document_url: `/api/sign/${rawToken}/document`,
  };
}

function sendPdf(res, bytes, filename) {
  sendStoredBytes(res, bytes, { contentType: "application/pdf", filename });
}

// Signing room (tokenized). The client sees the contract they sign and the documents they add.
app.get("/api/sign/:token", (req, res) => {
  const token = resolveToken(req.params.token);
  if (!token) return res.status(401).json({ error: "Invalid or expired token" });
  const { userAgent } = clientMeta(req);
  const party = db.prepare("SELECT status FROM envelope_parties WHERE id = ?").get(token.party_id);
  recordTokenAccess(token);

  if (party.status === "notified") {
    db.prepare("UPDATE envelope_parties SET status = 'viewed' WHERE id = ?").run(token.party_id);
    appendEvent({
      envelopeId: token.envelope_id,
      partyId: token.party_id,
      actor: "party",
      eventType: "document_viewed",
      userAgent,
    });
  }

  res.json(clientSigningSession(token, req.params.token));
});

app.get("/api/sign/:token/document", (req, res) => {
  const token = resolveToken(req.params.token);
  if (!token) return res.status(401).json({ error: "Invalid or expired token" });
  const doc = db
    .prepare(
      "SELECT * FROM documents WHERE envelope_id = ? AND kind = 'baked' ORDER BY created_at DESC LIMIT 1"
    )
    .get(token.envelope_id);
  if (!doc) return res.status(404).json({ error: "The contract is not ready yet" });
  recordTokenAccess(token);
  const type = storedMime(doc.storage_ref, "application/pdf");
  sendStoredBytes(res, readBytes(doc.storage_ref), { contentType: type, filename: "contract" });
});

app.get("/api/sign/:token/files/:fileId", (req, res) => {
  const token = resolveToken(req.params.token);
  if (!token) return res.status(401).json({ error: "Invalid or expired token" });
  const file = db
    .prepare(
      `SELECT * FROM evidence_files
       WHERE id = ? AND party_id = ? AND envelope_id = ? AND deleted_at IS NULL`
    )
    .get(req.params.fileId, token.party_id, token.envelope_id);
  if (!file) return res.status(403).json({ error: "Request rejected" });
  recordTokenAccess(token);
  sendStoredBytes(res, readBytes(file.storage_ref), {
    contentType: storedMime(file.storage_ref, file.mime || "application/octet-stream"),
    filename: file.original_name || "file",
  });
});

app.post("/api/sign/:token/fields", (req, res) => {
  try {
    const token = resolveToken(req.params.token);
    if (!token) return res.status(401).json({ error: "Invalid or expired token" });
    const { fieldId, value } = req.body || {};
    const field = getSignField(token.envelope_id, fieldId, token.role_id);
    if (!field) return res.status(400).json({ error: "Unknown field" });
    if (field.role_id !== token.role_id) {
      return res.status(403).json({ error: "Field not owned by this role" });
    }
    const valueHash = sha256(String(value ?? ""));
    const existing = db
      .prepare("SELECT id FROM field_values WHERE envelope_id = ? AND field_id = ?")
      .get(token.envelope_id, fieldId);
    if (existing) {
      db.prepare(
        `UPDATE field_values SET value = ?, value_hash = ?, captured_at = ?, captured_ip = NULL, party_id = ?
         WHERE id = ?`
      ).run(String(value ?? ""), valueHash, now(), token.party_id, existing.id);
    } else {
      db.prepare(
        `INSERT INTO field_values (
          id, envelope_id, field_id, party_id, value, value_hash, captured_at, captured_ip
        ) VALUES (?, ?, ?, ?, ?, ?, ?, NULL)`
      ).run(
        newId(),
        token.envelope_id,
        fieldId,
        token.party_id,
        String(value ?? ""),
        valueHash,
        now()
      );
    }
    appendEvent({
      envelopeId: token.envelope_id,
      partyId: token.party_id,
      actor: "party",
      eventType: "field_completed",
      metadata: { field_id: fieldId, field_key: field.field_key },
    });
    db.prepare(
      "UPDATE envelope_parties SET status = 'in_progress' WHERE id = ? AND status IN ('viewed','notified')"
    ).run(token.party_id);
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post("/api/sign/:token/evidence", upload.single("file"), (req, res) => {
  try {
    const token = resolveToken(req.params.token);
    if (!token) return res.status(401).json({ error: "Invalid or expired token" });
    const requirementId = String(req.body?.requirementId || "");
    const reqRow = db
      .prepare("SELECT * FROM evidence_requirements WHERE id = ?")
      .get(requirementId);
    if (!reqRow) return res.status(400).json({ error: "Unknown requirement" });
    if (reqRow.role_id !== token.role_id) {
      return res.status(403).json({ error: "Requirement not for this role" });
    }
    if (!req.file) return res.status(400).json({ error: "File required" });
    if (req.file.size > (reqRow.max_size_bytes || 10 * 1024 * 1024)) {
      return res.status(400).json({ error: "File too large" });
    }
    const buf = req.file.buffer;
    const isPdf = buf.slice(0, 5).toString() === "%PDF-";
    const isJpeg = buf[0] === 0xff && buf[1] === 0xd8;
    const isPng = buf.slice(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
    if (!(isPdf || isJpeg || isPng)) {
      return res.status(400).json({ error: "File content does not match PDF/JPEG/PNG" });
    }
    const mime = String(req.file.mimetype || "").toLowerCase();
    const accepted = JSON.parse(reqRow.accepted_mimes || "[]");
    if (
      accepted.length &&
      mime &&
      mime !== "application/octet-stream" &&
      !accepted.includes(mime)
    ) {
      return res.status(400).json({ error: `MIME not accepted: ${req.file.mimetype}` });
    }

    const stored = writeBytes(
      "evidence",
      `${token.party_id}-${reqRow.requirement_key}-${Date.now()}`,
      buf
    );
    const id = newId();
    const retention = new Date();
    retention.setFullYear(retention.getFullYear() + 6);
    db.prepare(
      `INSERT INTO evidence_files (
        id, party_id, envelope_id, requirement_id, review_status, original_name,
        mime, size_bytes, storage_ref, file_hash, uploaded_at, uploaded_ip,
        retention_expires_at
      ) VALUES (?, ?, ?, ?, 'uploaded', ?, ?, ?, ?, ?, ?, NULL, ?)`
    ).run(
      id,
      token.party_id,
      token.envelope_id,
      requirementId,
      req.file.originalname,
      req.file.mimetype,
      req.file.size,
      stored.storageRef,
      stored.sha256,
      now(),
      retention.toISOString()
    );
    appendEvent({
      envelopeId: token.envelope_id,
      partyId: token.party_id,
      actor: "party",
      eventType: "evidence_uploaded",
      metadata: {
        requirement_key: reqRow.requirement_key,
        evidence_file_id: id,
        file_hash: stored.sha256,
        original_name: req.file.originalname,
      },
    });
    res.status(201).json({
      ok: true,
      checklist: evidenceChecklist(token.party_id),
      gate: evidenceGateOpen(token.party_id),
    });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post("/api/sign/:token/sign", async (req, res) => {
  try {
    const token = resolveToken(req.params.token);
    if (!token) return res.status(401).json({ error: "Invalid or expired token" });
    const { typedName, consent } = req.body || {};
    if (!consent) return res.status(400).json({ error: "Consent required" });
    const signature = readSignatureInput(req.body);
    const { userAgent } = clientMeta(req);

    const result = await applySignatureAndCompleteParty({
      envelopeId: token.envelope_id,
      partyId: token.party_id,
      method: signature.method,
      signatureDataUrl: signature.dataUrl,
      typedName,
      userAgent,
      tokenRow: token,
    });

    if (result.nextPartyId) {
      inviteParty(token.envelope_id, result.nextPartyId, {
        baseUrl: publicBase(req),
        actor: "system",
      });
    }

    res.json({ ok: true, completed: !result.nextPartyId });
  } catch (err) {
    res.status(400).json({ error: err.message || "Sign failed" });
  }
});

app.post("/api/sign/:token/decline", (req, res) => {
  const token = resolveToken(req.params.token);
  if (!token) return res.status(401).json({ error: "Invalid or expired token" });
  const reason = req.body?.reason || "Declined";
  const { userAgent } = clientMeta(req);
  db.prepare(
    "UPDATE envelope_parties SET status = 'declined', declined_reason = ? WHERE id = ?"
  ).run(reason, token.party_id);
  db.prepare("UPDATE envelopes SET status = 'declined' WHERE id = ?").run(token.envelope_id);
  db.prepare(
    "UPDATE party_access_tokens SET revoked_at = ? WHERE party_id IN (SELECT id FROM envelope_parties WHERE envelope_id = ?)"
  ).run(now(), token.envelope_id);
  appendEvent({
    envelopeId: token.envelope_id,
    partyId: token.party_id,
    actor: "party",
    eventType: "declined",
    metadata: { reason },
    userAgent,
  });
  res.json({ ok: true, status: "declined" });
});

// Dev helper: mint a fresh link for a party (staff)
app.post("/api/envelopes/:id/dd/files", upload.single("file"), (req, res) => {
  try {
    const state = saveDueDiligenceFile(req.params.id, {
      roleKey: req.body?.roleKey,
      requirementKey: req.body?.requirementKey,
      nameChangeId: req.body?.nameChangeId || null,
      file: req.file,
    });
    res.status(201).json(state);
  } catch (err) {
    res.status(400).json({ error: err.message || "Upload failed" });
  }
});

app.post("/api/envelopes/:id/dd/name-changes", (req, res) => {
  try {
    res.status(201).json(
      addNameChange(req.params.id, {
        roleKey: req.body?.roleKey,
        previousName: req.body?.previousName,
        newName: req.body?.newName,
      })
    );
  } catch (err) {
    res.status(400).json({ error: err.message || "Could not add name change" });
  }
});

app.delete("/api/envelopes/:id/dd/name-changes/:changeId", (req, res) => {
  try {
    res.json(removeNameChange(req.params.id, req.params.changeId));
  } catch (err) {
    res.status(400).json({ error: err.message || "Could not remove name change" });
  }
});

app.post("/api/envelopes/:id/dd/office-changed", (req, res) => {
  try {
    res.json(setOfficeChanged(req.params.id, Boolean(req.body?.enabled)));
  } catch (err) {
    res.status(400).json({ error: err.message || "Could not update registered office" });
  }
});

const staffName = (req) => req.user?.name || req.user?.email || "";

app.put("/api/envelopes/:id/dd/settings", (req, res) => {
  try {
    res.json(saveDiligenceSettings(req.params.id, req.body || {}));
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post("/api/envelopes/:id/dd/pep", (req, res) => {
  try {
    res.json(savePepCheck(req.params.id, req.body || {}, staffName(req)));
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post("/api/envelopes/:id/dd/worker", (req, res) => {
  try {
    res.json(confirmWorkerArrangement(req.params.id, req.body || {}, staffName(req)));
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post("/api/envelopes/:id/dd/compile", async (req, res) => {
  try {
    const state = await compileDueDiligence(req.params.id, "staff");
    res.json(state);
  } catch (err) {
    res.status(400).json({ error: err.message || "Could not compile the due diligence pack" });
  }
});

app.post("/api/envelopes/:id/dd/sign-link", (req, res) => {
  try {
    const state = dueDiligenceState(req.params.id);
    if (!state.hasFile) throw new Error("Compile the due diligence pack before signing it");
    if (state.validatedAt) throw new Error("The broker has already signed this pack");
    res.json(brokerDiligenceUrl(req.params.id, publicBase(req)));
  } catch (err) {
    res.status(400).json({ error: err.message || "Could not open the pack for signing" });
  }
});

app.get("/api/envelopes/:id/due-diligence", (req, res) => {
  const bytes = readDueDiligence(req.params.id);
  if (!bytes) return res.status(404).json({ error: "Due diligence pack has not been compiled" });
  sendStoredBytes(res, bytes, { contentType: "application/pdf", filename: "due-diligence.pdf" });
});

function requireDiligenceToken(req, res) {
  const token = resolveToken(req.params.token);
  if (!token) {
    res.status(401).json({ error: "Invalid or expired link" });
    return null;
  }
  return token;
}

app.get("/api/diligence/:token", (req, res) => {
  try {
    const token = requireDiligenceToken(req, res);
    if (!token) return;
    recordTokenAccess(token);
    res.json(diligenceSession(token.party_id));
  } catch (err) {
    res.status(400).json({ error: err.message || "Could not open this page" });
  }
});

app.post("/api/diligence/:token/files", upload.single("file"), (req, res) => {
  try {
    const token = requireDiligenceToken(req, res);
    if (!token) return;
    const role = db.prepare("SELECT * FROM template_roles WHERE id = ?").get(token.role_id);
    saveDueDiligenceFile(token.envelope_id, {
      roleKey: role.role_key,
      requirementKey: req.body?.requirementKey,
      nameChangeId: req.body?.nameChangeId || null,
      file: req.file,
      partyId: token.party_id,
    });
    res.status(201).json(diligenceSession(token.party_id));
  } catch (err) {
    res.status(400).json({ error: err.message || "Upload failed" });
  }
});

app.post("/api/diligence/:token/name-changes", (req, res) => {
  try {
    const token = requireDiligenceToken(req, res);
    if (!token) return;
    const role = db.prepare("SELECT * FROM template_roles WHERE id = ?").get(token.role_id);
    addNameChange(token.envelope_id, {
      roleKey: role.role_key,
      previousName: req.body?.previousName,
      newName: req.body?.newName,
      partyId: token.party_id,
    });
    res.status(201).json(diligenceSession(token.party_id));
  } catch (err) {
    res.status(400).json({ error: err.message || "Could not add name change" });
  }
});

app.delete("/api/diligence/:token/name-changes/:changeId", (req, res) => {
  try {
    const token = requireDiligenceToken(req, res);
    if (!token) return;
    const role = db.prepare("SELECT * FROM template_roles WHERE id = ?").get(token.role_id);
    const change = db
      .prepare("SELECT * FROM company_name_changes WHERE id = ? AND envelope_id = ?")
      .get(req.params.changeId, token.envelope_id);
    if (!change || change.role_key !== role.role_key) {
      return res.status(404).json({ error: "Name change not found" });
    }
    removeNameChange(token.envelope_id, req.params.changeId);
    res.json(diligenceSession(token.party_id));
  } catch (err) {
    res.status(400).json({ error: err.message || "Could not remove name change" });
  }
});

app.post("/api/diligence/:token/office-changed", (req, res) => {
  try {
    const token = requireDiligenceToken(req, res);
    if (!token) return;
    const role = db.prepare("SELECT * FROM template_roles WHERE id = ?").get(token.role_id);
    if (role.role_key !== "supplier") {
      return res.status(403).json({ error: "Only the contractor records a registered-office change" });
    }
    setOfficeChanged(token.envelope_id, Boolean(req.body?.enabled));
    res.json(diligenceSession(token.party_id));
  } catch (err) {
    res.status(400).json({ error: err.message || "Could not update registered office" });
  }
});

app.post("/api/diligence/:token/submit", async (req, res) => {
  try {
    const token = requireDiligenceToken(req, res);
    if (!token) return;
    const role = db.prepare("SELECT * FROM template_roles WHERE id = ?").get(token.role_id);
    submitDueDiligence(token.envelope_id, role.role_key, token.party_id);
    res.json(diligenceSession(token.party_id));
  } catch (err) {
    res.status(400).json({ error: err.message || "Could not submit documents" });
  }
});

app.get("/api/diligence/:token/pack", (req, res) => {
  try {
    const token = requireDiligenceToken(req, res);
    if (!token) return;
    const role = db.prepare("SELECT * FROM template_roles WHERE id = ?").get(token.role_id);
    if (role.role_key !== "agency") {
      return res.status(403).json({ error: "Only the broker can open the compiled pack" });
    }
    const bytes = readDueDiligence(token.envelope_id);
    if (!bytes) return res.status(404).json({ error: "The due diligence pack is not ready yet" });
    sendStoredBytes(res, bytes, { contentType: "application/pdf", filename: "due-diligence.pdf" });
  } catch (err) {
    res.status(400).json({ error: err.message || "Could not open the pack" });
  }
});

app.post("/api/diligence/:token/sign", async (req, res) => {
  try {
    const token = requireDiligenceToken(req, res);
    if (!token) return;
    const { userAgent } = clientMeta(req);
    await signDueDiligence(token.envelope_id, {
      partyId: token.party_id,
      signature: readSignatureInput(req.body),
      typedName: req.body?.typedName,
      userAgent,
    });
    res.json(diligenceSession(token.party_id));
  } catch (err) {
    res.status(400).json({ error: err.message || "Could not sign the pack" });
  }
});

app.post("/api/envelopes/:id/parties/:partyId/link", async (req, res) => {
  try {
    const party = db
      .prepare("SELECT id FROM envelope_parties WHERE id = ? AND envelope_id = ?")
      .get(req.params.partyId, req.params.id);
    if (!party) return res.status(404).json({ error: "Party not found" });
    assertSignsByLink(party.id);
    const envelope = db.prepare("SELECT status FROM envelopes WHERE id = ?").get(req.params.id);
    if (envelope.status !== "in_progress") throw new Error("Send the contract first");
    await bakeInSignedPack(req.params.id, { actor: "staff" });
    const result = inviteParty(req.params.id, req.params.partyId, {
      baseUrl: publicBase(req),
      actor: "staff",
    });
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

function clientBuildDir() {
  const candidates = [
    path.resolve(__dirname, "../../client/dist"),
    path.resolve(process.cwd(), "client/dist"),
  ];
  return (
    candidates.find((dir) => fs.existsSync(path.join(dir, "index.html"))) || candidates[0]
  );
}

if (isProd) {
  const clientDist = clientBuildDir();
  app.use(express.static(clientDist));
  app.get("*", (req, res, next) => {
    if (String(req.path || "").toLowerCase().startsWith("/api")) return next();
    res.sendFile(path.join(clientDist, "index.html"));
  });
}

app.use((req, res, next) => {
  if (!String(req.path || "").toLowerCase().startsWith("/api")) return next();
  res.status(404).json({ error: `No such request (${req.method} ${req.path})` });
});

app.use((err, _req, res, _next) => {
  console.error(redactDatabaseUrl(err?.message || "Request failed"));
  res.status(400).json({ error: "Request failed" });
});

export function startServer() {
  const empty = Object.entries(dataCounts()).filter(([, count]) => count === 0).map(([name]) => name);
  if (empty.length) console.error(`Startup warning: these record counts are zero: ${empty.join(", ")}`);
  app.listen(PORT, () => {
    console.log(`Attest API on http://localhost:${PORT}`);
    console.log(`Public base URL: ${BASE_URL}`);
  });
}

export default app;
export { app };
