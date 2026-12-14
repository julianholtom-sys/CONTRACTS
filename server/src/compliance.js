import { db, now } from "./db.js";
import { smtpConfig } from "./smtp.js";

const ID = "default";

const RECORDED = {
  display_name: "Certus Check",
  legal_name: "Certus Check",
  from_address: "info@certus-check.com",
  smtp_host: "smtp.gmail.com",
  smtp_port: 587,
  smtp_user: "info@certus-check.com",
  smtp_provider: "gmail",
  intro_email_text: [
    '<div style="font-family:Inter,Arial,Helvetica,sans-serif;color:#14151a;font-size:15px;line-height:1.6;">',
    '<p style="margin:0 0 14px;">Good morning,</p>',
    '<p style="margin:0 0 14px;">I\'m <strong>Marcus Jameson</strong>, Compliance &amp; Contracts Manager of {{compliance_name}}, on behalf of <strong>{{broker_name}}</strong>.</p>',
    '<p style="margin:0;">The contract is sent for signature by {{other_parties}}.</p>',
    "</div>",
  ].join(""),
  email_signature_text: [
    "Marcus Jameson",
    "Compliance & Contracts Manager",
    "Certus Check",
    "info@certus-check.com",
    "0333 050 9022",
    "100 Barbirolli Square",
    "Manchester",
    "M2 3AB",
    "certus-check.com",
  ].join("\n"),
  email_signature_html: [
    '<table cellpadding="0" cellspacing="0" border="0" style="font-family:Inter,Arial,Helvetica,sans-serif;color:#14151a;font-size:14px;line-height:1.45;">',
    "<tr>",
    '<td style="padding-right:16px;vertical-align:top;">',
    '<a href="https://certus-check.com"><img src="/certus-check-logo.png" alt="Certus Check" width="148" style="display:block;border:0;width:148px;height:auto;"></a>',
    "</td>",
    '<td style="border-left:2px solid #003ea0;padding-left:16px;vertical-align:top;">',
    '<div style="font-size:16px;font-weight:600;color:#003ea0;">Marcus Jameson</div>',
    '<div style="color:#566380;">Compliance &amp; Contracts Manager</div>',
    '<div style="font-weight:600;margin-top:8px;">Certus Check</div>',
    '<div style="margin-top:8px;"><a href="mailto:info@certus-check.com" style="color:#003ea0;text-decoration:none;">info@certus-check.com</a></div>',
    '<div><a href="tel:+443330509022" style="color:#003ea0;text-decoration:none;">0333 050 9022</a></div>',
    '<div style="margin-top:8px;color:#566380;">100 Barbirolli Square<br>Manchester<br>M2 3AB</div>',
    '<div style="margin-top:8px;"><a href="https://certus-check.com" style="color:#003ea0;text-decoration:none;">certus-check.com</a></div>',
    "</td>",
    "</tr>",
    "</table>",
  ].join(""),
};

function blankHtml(value) {
  return !String(value || "")
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .trim();
}

/** Fill an empty compliance company with the details on record. Never writes a mailbox password. */
export function ensureRecordedCompliance() {
  const row = getComplianceCompany();
  const empty = (value) => !String(value || "").trim();
  if (
    !empty(row.display_name) ||
    !empty(row.from_address) ||
    !empty(row.intro_email_text) ||
    !empty(row.email_signature_text)
  ) {
    const patch = {};
    if (empty(row.display_name)) patch.display_name = RECORDED.display_name;
    if (empty(row.legal_name)) patch.legal_name = RECORDED.legal_name;
    if (empty(row.from_address)) patch.from_address = RECORDED.from_address;
    if (empty(row.smtp_host)) patch.smtp_host = RECORDED.smtp_host;
    if (!row.smtp_port) patch.smtp_port = RECORDED.smtp_port;
    if (empty(row.smtp_user)) patch.smtp_user = RECORDED.smtp_user;
    if (empty(row.smtp_provider)) patch.smtp_provider = RECORDED.smtp_provider;
    if (blankHtml(row.intro_email_text)) {
      patch.intro_email_text = RECORDED.intro_email_text;
    }
    if (blankHtml(row.email_signature_html) || /logo-blue\.png/i.test(row.email_signature_html || "")) {
      patch.email_signature_text = RECORDED.email_signature_text;
      patch.email_signature_html = RECORDED.email_signature_html;
    }
    if (Object.keys(patch).length) saveComplianceCompany(patch);
    return getComplianceCompany();
  }
  saveComplianceCompany({
    display_name: RECORDED.display_name,
    legal_name: RECORDED.legal_name,
    company_number: "",
    registered_office: "",
    from_address: RECORDED.from_address,
    smtp_host: RECORDED.smtp_host,
    smtp_port: RECORDED.smtp_port,
    smtp_user: RECORDED.smtp_user,
    smtp_provider: RECORDED.smtp_provider,
    intro_email_text: RECORDED.intro_email_text,
    email_signature_text: RECORDED.email_signature_text,
    email_signature_html: RECORDED.email_signature_html,
  });
  return getComplianceCompany();
}

function sourceFromBroker() {
  return (
    db
      .prepare(
        `SELECT intro_email_text, email_signature_html, email_signature_text
         FROM entities
         WHERE intro_email_text IS NOT NULL AND trim(intro_email_text) != ''
         ORDER BY created_at
         LIMIT 1`
      )
      .get() || {}
  );
}

export function getComplianceCompany() {
  let row = db.prepare("SELECT * FROM compliance_company WHERE id = ?").get(ID);
  if (!row) {
    const source = sourceFromBroker();
    db.prepare(
      `INSERT INTO compliance_company (
        id, display_name, legal_name, company_number, registered_office, from_address,
        intro_email_text, email_signature_html, email_signature_text, updated_at
      ) VALUES (?, '', '', '', '', '', ?, ?, ?, ?)`
    ).run(
      ID,
      source.intro_email_text || "",
      source.email_signature_html || "",
      source.email_signature_text || "",
      now()
    );
    row = db.prepare("SELECT * FROM compliance_company WHERE id = ?").get(ID);
  }
  return row;
}

export function publicCompliance(row = getComplianceCompany()) {
  return {
    display_name: row.display_name || "",
    legal_name: row.legal_name || "",
    company_number: row.company_number || "",
    registered_office: row.registered_office || "",
    from_address: row.from_address || "",
    intro_email_text: row.intro_email_text || "",
    email_signature_html: row.email_signature_html || "",
    email_signature_text: row.email_signature_text || "",
    smtp_host: row.smtp_host || "",
    smtp_port: row.smtp_port || 587,
    smtp_user: row.smtp_user || "",
    smtp_provider: row.smtp_provider || "gmail",
    smtp_configured: Boolean(smtpConfig(row)),
    updated_at: row.updated_at || null,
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

export function saveComplianceCompany(input = {}) {
  const current = getComplianceCompany();
  const pass = String(input.smtp_pass || "").trim() ? String(input.smtp_pass).trim() : current.smtp_pass;
  const signatureText =
    input.email_signature_text != null
      ? String(input.email_signature_text)
      : current.email_signature_text;
  db.prepare(
    `UPDATE compliance_company SET
      display_name = ?, legal_name = ?, company_number = ?, registered_office = ?,
      from_address = ?, intro_email_text = ?, email_signature_html = ?, email_signature_text = ?,
      smtp_host = ?, smtp_port = ?, smtp_user = ?, smtp_pass = ?, smtp_provider = ?, updated_at = ?
     WHERE id = ?`
  ).run(
    String(input.display_name ?? current.display_name ?? "").trim(),
    String(input.legal_name ?? current.legal_name ?? "").trim(),
    String(input.company_number ?? current.company_number ?? "").trim(),
    String(input.registered_office ?? current.registered_office ?? "").trim(),
    String(input.from_address ?? current.from_address ?? "").trim(),
    input.intro_email_text != null && !blankHtml(input.intro_email_text)
      ? String(input.intro_email_text)
      : blankHtml(current.intro_email_text)
        ? RECORDED.intro_email_text
        : current.intro_email_text,
    input.email_signature_html != null && String(input.email_signature_html).trim()
      ? String(input.email_signature_html)
      : signatureHtml(signatureText),
    signatureText,
    String(input.smtp_host ?? current.smtp_host ?? "").trim(),
    Number(input.smtp_port || current.smtp_port || 587),
    String(input.smtp_user ?? current.smtp_user ?? "").trim(),
    pass || null,
    String(input.smtp_provider ?? current.smtp_provider ?? "gmail").trim(),
    now(),
    ID
  );
  return publicCompliance(getComplianceCompany());
}
