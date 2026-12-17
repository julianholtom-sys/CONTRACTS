import { useEffect, useRef, useState } from "react";
import { api } from "../api.js";
import GmailSignatureEditor from "../GmailSignatureEditor.jsx";
import {
  extractGmailFragment,
  htmlToText,
  inlineSignatureImages,
  isHtmlSignatureFile,
} from "../gmailSignature.js";
import { introForBroker } from "../introEmail.js";
import ConfirmDialog from "../ConfirmDialog.jsx";
import { EmptyState, ErrorState, LoadingState, PageHeader } from "../ui.jsx";

const empty = {
  display_name: "",
  legal_name: "",
  company_number: "",
  registered_office: "",
  from_address: "",
  intro_email_text: "",
  email_signature_html: "",
  email_signature_text: "",
  smtp_host: "smtp.gmail.com",
  smtp_port: 587,
  smtp_user: "",
  smtp_pass: "",
  smtp_provider: "gmail",
  smtp_configured: false,
};

export default function ComplianceCompany({ brokerName = "", embedded = false }) {
  const [form, setForm] = useState(empty);
  const [saved, setSaved] = useState(null);
  const [adding, setAdding] = useState(false);
  const [pendingRemove, setPendingRemove] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [testing, setTesting] = useState(false);
  const [mailResult, setMailResult] = useState(null);
  const mailResultRef = useRef(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    api
      .compliance()
      .then((data) => {
        setSaved(data);
        setForm(data ? { ...empty, ...data, smtp_pass: "" } : empty);
      })
      .catch((err) => setError(err.message))
      .finally(() => setReady(true));
  }, []);

  function setField(key, value) {
    setForm((current) => ({ ...current, [key]: value }));
  }

  const previewBroker = brokerName || "the broker";
  const [previewShape, setPreviewShape] = useState("three");
  const preview = introForBroker(form.intro_email_text, previewBroker, {
    complianceName: form.display_name,
    partyShape: previewShape,
  });

  async function onSave(event) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const next = adding
        ? await api.addCompliance({ ...form, company_number: "" })
        : await api.saveCompliance({ ...form, company_number: "" });
      setSaved(next);
      setAdding(false);
      setForm({ ...empty, ...next, smtp_pass: "" });
      setNotice(adding ? "Compliance company added" : "Changes saved");
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function onSignatureFile(file) {
    if (!file) return;
    setBusy(true);
    setError("");
    try {
      const resolveImages = (url) =>
        api
          .ingestImage(url)
          .then((result) => result.dataUrl)
          .catch(() => "");
      let html = "";
      if (isHtmlSignatureFile(file)) {
        html = await inlineSignatureImages(extractGmailFragment(await file.text()), [], {
          fetchRemote: resolveImages,
        });
      } else if (String(file.type || "").startsWith("image/")) {
        html = await inlineSignatureImages("", [file], { fetchRemote: resolveImages });
      } else {
        throw new Error("Paste the Gmail signature, or choose an HTML export or an image.");
      }
      setForm((current) => ({
        ...current,
        email_signature_html: html,
        email_signature_text: htmlToText(html),
      }));
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function onTest() {
    setTesting(true);
    setError("");
    setNotice("");
    setMailResult(null);
    try {
      const result = await api.testComplianceMail({
        smtp_host: form.smtp_host,
        smtp_port: form.smtp_port,
        smtp_user: form.smtp_user,
        smtp_pass: form.smtp_pass,
        from_address: form.from_address,
      });
      setMailResult({
        ok: true,
        text: `Connected to ${result.host} on port ${result.port}.`,
      });
    } catch (err) {
      setMailResult({
        ok: false,
        text: err.message || "The mailbox connection failed.",
      });
    } finally {
      setTesting(false);
    }
  }

  useEffect(() => {
    if (mailResult) mailResultRef.current?.scrollIntoView({ block: "nearest" });
  }, [mailResult]);

  if (!ready && !error) return <LoadingState>Loading the compliance company…</LoadingState>;

  return (
    <div>
      {embedded ? null : (
        <PageHeader
          title="Compliance company"
          lede="Contracts and due diligence packs are sent by this company, on behalf of the broker. The introductory email comes from here."
        />
      )}
      <ErrorState>{error}</ErrorState>
      {!saved && !adding && notice ? <p className="verify-ok">{notice}</p> : null}
      {!saved && !adding ? (
        <>
          <EmptyState title="No compliance company">
            Add the company that sends contracts and due diligence packs.
          </EmptyState>
          <div className="toolbar">
            <button className="btn" type="button" onClick={() => setAdding(true)}>
              Add compliance company
            </button>
          </div>
        </>
      ) : null}
      {saved || adding ? (
      <form className="panel form-grid" onSubmit={onSave}>
        <h2>{adding ? "Add compliance company" : "Change compliance company"}</h2>
        <label>
          Display name
          <input
            value={form.display_name}
            onChange={(e) => setField("display_name", e.target.value)}
            placeholder="Compliance company"
            required
          />
        </label>
        <label>
          Legal name
          <input
            value={form.legal_name}
            onChange={(e) => setField("legal_name", e.target.value)}
            placeholder="Legal name"
          />
        </label>
        <label>
          Registered office
          <input
            value={form.registered_office}
            onChange={(e) => setField("registered_office", e.target.value)}
            placeholder="Street, city, postcode"
          />
        </label>
        <label>
          From address
          <input
            type="email"
            value={form.from_address}
            onChange={(e) => setField("from_address", e.target.value)}
            placeholder="contracts@compliance.example"
            required
          />
        </label>
        <p className="muted">
          {form.smtp_configured
            ? "A mailbox password is already saved."
            : "Add the mailbox login below so messages send from this address."}
        </p>

        <h2>Introductory email</h2>
        <p className="muted">
          Write {"{{broker_name}}"} where the broker should be named and {"{{compliance_name}}"} for
          this company’s name. {"{{other_parties}}"} reads “the Contractor and the Client” on a 3-way
          contract and “the Contractor, the Supplier and the Client” on a 4-way. The greeting
          becomes Good morning or Good afternoon from this computer’s clock. If the
          broker’s name is missing, a line is added: this contract and due diligence
          pack are sent on behalf of that broker.
        </p>
        <label>
          Intro text
          <GmailSignatureEditor
            html={form.intro_email_text}
            onChange={({ html }) => setField("intro_email_text", html)}
          />
        </label>
        <label>
          Preview as
          <select value={previewShape} onChange={(e) => setPreviewShape(e.target.value)}>
            <option value="three">3-way contract</option>
            <option value="four">4-way contract</option>
          </select>
        </label>
        <label>
          How it reads for {previewBroker}
          <div
            className="intro-preview"
            dangerouslySetInnerHTML={{
              __html: `${preview}${form.email_signature_html ? `<div style="margin-top:18px;">${form.email_signature_html}</div>` : ""}`,
            }}
          />
        </label>
        <h2>Gmail signature</h2>
        <p className="muted">
          Paste from Gmail Settings → General → Signature. Formatting, links, and
          images are kept.
        </p>
        <label>
          Signature
          <GmailSignatureEditor
            html={form.email_signature_html}
            resolveImages={(url) =>
              api
                .ingestImage(url)
                .then((result) => result.dataUrl)
                .catch(() => "")
            }
            onChange={({ html, text }) =>
              setForm((current) => ({
                ...current,
                email_signature_html: html,
                email_signature_text: text,
              }))
            }
          />
        </label>
        <label>
          Signature file (optional)
          <input
            type="file"
            accept=".html,.htm,.png,.jpg,.jpeg,.gif,.webp"
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = "";
              onSignatureFile(file);
            }}
          />
        </label>

        <h2>Mailbox</h2>
        <label>
          SMTP host
          <input
            value={form.smtp_host}
            onChange={(e) => setField("smtp_host", e.target.value)}
            placeholder="smtp.gmail.com"
          />
        </label>
        <label>
          SMTP port
          <input
            value={form.smtp_port}
            onChange={(e) => setField("smtp_port", e.target.value)}
            placeholder="587"
          />
        </label>
        <label>
          Mailbox username
          <input
            value={form.smtp_user}
            onChange={(e) => setField("smtp_user", e.target.value)}
            placeholder="contracts@compliance.example"
          />
        </label>
        <label>
          Mailbox password
          <input
            type="password"
            value={form.smtp_pass}
            onChange={(e) => setField("smtp_pass", e.target.value)}
            placeholder={form.smtp_configured ? "Saved — enter a new one to replace it" : "Mailbox password"}
          />
        </label>
        {notice ? <p className="verify-ok">{notice}</p> : null}
        <div className="toolbar">
          <button className="btn" type="submit" disabled={busy || testing}>
            {busy ? "Saving…" : adding ? "Add compliance company" : "Save changes"}
          </button>
          <button className="btn secondary" type="button" onClick={onTest} disabled={busy || testing}>
            {testing ? "Testing…" : "Test mailbox connection"}
          </button>
          {adding ? (
            <button
              className="btn secondary"
              type="button"
              disabled={busy || testing}
              onClick={() => {
                setAdding(false);
                setForm(empty);
                setError("");
              }}
            >
              Cancel
            </button>
          ) : (
            <button className="btn danger" type="button" disabled={busy || testing} onClick={() => setPendingRemove(true)}>
              Remove
            </button>
          )}
        </div>
        {mailResult ? (
          <p
            ref={mailResultRef}
            className={mailResult.ok ? "mail-result ok" : "mail-result bad"}
            role={mailResult.ok ? "status" : "alert"}
          >
            {mailResult.text}
          </p>
        ) : null}
      </form>
      ) : null}
      {pendingRemove ? (
        <ConfirmDialog
          title="Are you sure?"
          message={`Remove ${saved?.display_name || "the compliance company"}? Contracts will not be sent until another is added.`}
          confirmLabel="Yes, remove"
          busy={busy}
          busyLabel="Removing…"
          onCancel={() => (busy ? null : setPendingRemove(false))}
          onConfirm={async () => {
            setBusy(true);
            setError("");
            setNotice("");
            try {
              await api.deleteCompliance();
              setSaved(null);
              setForm(empty);
              setAdding(false);
              setPendingRemove(false);
              setNotice("Compliance company removed");
            } catch (err) {
              setError(err.message);
            } finally {
              setBusy(false);
            }
          }}
        />
      ) : null}
    </div>
  );
}
