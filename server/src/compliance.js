import { db, now } from "./db.js";
import { smtpConfig } from "./smtp.js";

const ID = "default";

export function findComplianceCompany() {
  return db.prepare("SELECT * FROM compliance_company WHERE id = ?").get(ID) || null;
}

/** The saved company, or a blank record when none has been added. Does not create one. */
export function getComplianceCompany() {
  return (
    findComplianceCompany() || {
      id: ID,
      display_name: "",
      legal_name: "",
      company_number: "",
      registered_office: "",
      from_address: "",
      intro_email_text: "",
      email_signature_html: "",
      email_signature_text: "",
      smtp_host: "",
      smtp_port: 587,
      smtp_user: "",
      smtp_pass: null,
      smtp_provider: "gmail",
      updated_at: null,
    }
  );
}

export function publicCompliance(row) {
  if (!row?.updated_at && !findComplianceCompany()) return null;
  const saved = row?.updated_at ? row : findComplianceCompany();
  if (!saved) return null;
  return {
    display_name: saved.display_name || "",
    legal_name: saved.legal_name || "",
    company_number: "",
    registered_office: saved.registered_office || "",
    from_address: saved.from_address || "",
    intro_email_text: saved.intro_email_text || "",
    email_signature_html: saved.email_signature_html || "",
    email_signature_text: saved.email_signature_text || "",
    smtp_host: saved.smtp_host || "",
    smtp_port: saved.smtp_port || 587,
    smtp_user: saved.smtp_user || "",
    smtp_provider: saved.smtp_provider || "gmail",
    smtp_configured: Boolean(smtpConfig(saved)),
    updated_at: saved.updated_at || null,
  };
}

function signatureHtml(text) {
  const trimmed = String(text || "").trim();
  if (!trimmed) return "";
  return trimmed
    .split(/\n{2,}/)
    .map(
      (block) =>
        `<p>${block
          .replace(/&/g, "&amp;")
          .replace(/</g, "&lt;")
          .replace(/>/g, "&gt;")
          .replace(/\n/g, "<br/>")}</p>`
    )
    .join("");
}

function written(input, current, key) {
  if (input[key] == null) return current[key] || "";
  return String(input[key]);
}

function fieldsFrom(input, current) {
  const displayName = String(input.display_name ?? current.display_name ?? "").trim();
  const fromAddress = String(input.from_address ?? current.from_address ?? "").trim();
  if (!displayName) throw new Error("Display name is required");
  if (!fromAddress.includes("@")) throw new Error("A from address is required");
  const signatureText = written(input, current, "email_signature_text");
  const signatureMarkup =
    input.email_signature_html == null
      ? current.email_signature_html || signatureHtml(signatureText)
      : String(input.email_signature_html).trim()
        ? String(input.email_signature_html)
        : signatureHtml(signatureText);
  const pass = String(input.smtp_pass || "").trim() ? String(input.smtp_pass).trim() : current.smtp_pass || null;
  return {
    displayName,
    legalName: String(input.legal_name ?? current.legal_name ?? "").trim(),
    office: String(input.registered_office ?? current.registered_office ?? "").trim(),
    fromAddress,
    intro: input.intro_email_text != null ? String(input.intro_email_text) : current.intro_email_text || "",
    signatureMarkup,
    signatureText,
    host: String(input.smtp_host ?? current.smtp_host ?? "").trim(),
    port: Number(input.smtp_port || current.smtp_port || 587),
    user: String(input.smtp_user ?? current.smtp_user ?? "").trim(),
    pass,
    provider: String(input.smtp_provider ?? current.smtp_provider ?? "gmail").trim() || "gmail",
  };
}

export function createComplianceCompany(input = {}) {
  if (findComplianceCompany()) throw new Error("A compliance company is already saved");
  const fields = fieldsFrom(input, {});
  db.prepare(
    `INSERT INTO compliance_company (
      id, display_name, legal_name, company_number, registered_office, from_address,
      intro_email_text, email_signature_html, email_signature_text,
      smtp_host, smtp_port, smtp_user, smtp_pass, smtp_provider, updated_at
    ) VALUES (?, ?, ?, '', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    ID,
    fields.displayName,
    fields.legalName,
    fields.office,
    fields.fromAddress,
    fields.intro,
    fields.signatureMarkup,
    fields.signatureText,
    fields.host,
    fields.port,
    fields.user,
    fields.pass,
    fields.provider,
    now()
  );
  return publicCompliance(findComplianceCompany());
}

export function saveComplianceCompany(input = {}) {
  const current = findComplianceCompany();
  if (!current) throw new Error("Add a compliance company first");
  const fields = fieldsFrom(input, current);
  db.prepare(
    `UPDATE compliance_company SET
      display_name = ?, legal_name = ?, company_number = '', registered_office = ?,
      from_address = ?, intro_email_text = ?, email_signature_html = ?, email_signature_text = ?,
      smtp_host = ?, smtp_port = ?, smtp_user = ?, smtp_pass = ?, smtp_provider = ?, updated_at = ?
     WHERE id = ?`
  ).run(
    fields.displayName,
    fields.legalName,
    fields.office,
    fields.fromAddress,
    fields.intro,
    fields.signatureMarkup,
    fields.signatureText,
    fields.host,
    fields.port,
    fields.user,
    fields.pass,
    fields.provider,
    now(),
    ID
  );
  return publicCompliance(findComplianceCompany());
}

export function deleteComplianceCompany() {
  if (!findComplianceCompany()) throw new Error("No compliance company to remove");
  db.prepare("DELETE FROM compliance_company WHERE id = ?").run(ID);
}
