import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { api } from "../api.js";
import { emptyParty } from "../PartyFields.jsx";
import SaveProgressBar from "../SaveProgressBar.jsx";
import SavedSignature from "../SavedSignature.jsx";

const COPY = {
  contractor: {
    title: "Contractors",
    one: "Contractor",
    path: "/contractors",
    intro: "Each contractor belongs to one broker. Add the company number and the documents Companies House does not hold.",
  },
  supplier: {
    title: "Suppliers",
    one: "Supplier",
    path: "/suppliers",
    intro: "Each supplier belongs to one broker. Add the company number and the HMRC PAYE letter.",
  },
};

export default function PartyRecords({ kind }) {
  const { id } = useParams();
  const copy = COPY[kind];
  if (!id) return <PartyList kind={kind} copy={copy} />;
  return <PartyEditor kind={kind} copy={copy} id={id} />;
}

function PartyList({ kind, copy }) {
  const [rows, setRows] = useState([]);
  const [error, setError] = useState("");

  useEffect(() => {
    api
      .parties(kind)
      .then(setRows)
      .catch((err) => setError(err.message));
  }, [kind]);

  const groups = [];
  for (const row of rows) {
    const name = kind === "contractor" || kind === "supplier" ? row.broker_name || "No broker" : "";
    const group = groups.find((item) => item.name === name);
    if (group) group.rows.push(row);
    else groups.push({ name, rows: [row] });
  }

  return (
    <div>
      <section className="hero-panel">
        <h1>{copy.title}</h1>
        <p>{copy.intro}</p>
      </section>
      <div className="toolbar">
        <Link className="btn" to={`${copy.path}/new`}>
          Add {copy.one.toLowerCase()}
        </Link>
      </div>
      {error ? <p className="error">{error}</p> : null}
      {groups.map((group) => (
        <div key={group.name || "all"} className="envelope-list">
          {group.name ? <h2>{group.name}</h2> : null}
          {group.rows.map((row) => (
            <div className="envelope-row" key={row.id}>
              <Link to={`${copy.path}/${row.id}`} className="envelope-row-main">
                <h3>
                  {row.company_name}
                  {row.is_sample ? " (sample)" : ""}
                </h3>
                <div className="meta">
                  {row.company_number || "No company number"} · {row.signer_name}
                  {row.uploadsComplete ? " · documents on file" : " · documents still needed"}
                </div>
              </Link>
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

function PartyEditor({ kind, copy, id }) {
  const navigate = useNavigate();
  const isNew = id === "new";
  const [form, setForm] = useState(emptyParty());
  const [entities, setEntities] = useState([]);
  const [record, setRecord] = useState(null);
  const [details, setDetails] = useState(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [fetchNote, setFetchNote] = useState("");
  const [busy, setBusy] = useState("");
  const formRef = useRef(null);

  useEffect(() => {
    if (kind !== "contractor" && kind !== "supplier") return;
    api
      .bootstrap()
      .then((boot) => setEntities(boot.entities || []))
      .catch(() => {});
  }, [kind]);

  useEffect(() => {
    if (isNew) return;
    api
      .party(id)
      .then((data) => {
        setRecord(data);
        setForm(formFrom(data));
        setDetails(detailsFrom(data));
      })
      .catch((err) => setError(err.message));
  }, [id, isNew]);

  function setField(key, value) {
    setForm((current) => ({ ...current, [key]: value }));
  }

  const formDirty = isNew
    ? JSON.stringify(formFrom(form)) !== JSON.stringify(formFrom(emptyParty()))
    : Boolean(record) && JSON.stringify(formFrom(form)) !== JSON.stringify(formFrom(record));
  const detailsDirty =
    Boolean(record && details) && JSON.stringify(details) !== JSON.stringify(detailsFrom(record));

  function onSaveProgress() {
    if (formDirty && !formRef.current?.reportValidity()) return;
    onSave();
  }

  async function onSave(event) {
    event?.preventDefault();
    setBusy("save");
    setError("");
    setNotice("");
    try {
      let saved = record;
      if (formDirty) {
        saved = isNew ? await api.saveParty(kind, form) : await api.updateParty(id, form);
        setRecord(saved);
        setForm(formFrom(saved));
      }
      if (!isNew && detailsDirty) {
        saved = await api.savePartyDetails(id, details);
        setRecord(saved);
        setDetails(detailsFrom(saved));
      }
      setNotice("Progress saved");
      if (isNew) navigate(`${copy.path}/${saved.id}`);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy("");
    }
  }

  async function onFetch() {
    setBusy("fetch");
    setError("");
    setNotice("");
    setFetchNote("Fetching Companies House and the UK Sanctions List…");
    try {
      const typed = String(form.company_number || "").trim();
      if (!typed) throw new Error("Add the company number first");
      let current = record;
      if (formDirty) {
        current = await api.updateParty(record.id, form);
        setRecord(current);
        setForm(formFrom(current));
      }
      const saved = await api.fetchPartyRegistry(current.id);
      setRecord(saved);
      setForm((currentForm) => ({
        ...currentForm,
        company_name: saved.company_name,
        company_number: saved.company_number,
      }));
      setFetchNote(
        saved.registry?.error
          ? `Fetched with a warning: ${saved.registry.error}`
          : "Updated from Companies House."
      );
    } catch (err) {
      setFetchNote(err.message);
    } finally {
      setBusy("");
    }
  }

  async function onUpload(key, file) {
    setBusy(key);
    setError("");
    try {
      setRecord(await api.uploadPartyFile(record.id, key, file));
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy("");
    }
  }

  return (
    <div>
      <section className="hero-panel">
        <h1>{isNew ? `Add a ${copy.one.toLowerCase()}` : form.company_name || copy.one}</h1>
        <p>{copy.intro}</p>
      </section>
      <div className="toolbar">
        <Link className="btn secondary" to={copy.path}>
          All {copy.title.toLowerCase()}
        </Link>
      </div>
      {error ? <p className="error">{error}</p> : null}
      {notice ? <p className="meta">{notice}</p> : null}
      <form ref={formRef} className="panel form-grid" onSubmit={onSave}>
        <h2>Company</h2>
        {kind === "contractor" || kind === "supplier" ? (
          <label>
            Broker
            <select
              value={form.entity_id || ""}
              onChange={(e) => setField("entity_id", e.target.value)}
              required
              disabled={!isNew && Boolean(record?.entity_id)}
            >
              <option value="">Choose a broker</option>
              {entities.map((entity) => (
                <option key={entity.id} value={entity.id}>
                  {entity.display_name}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        <label>
          Company number
          <input
            value={form.company_number || ""}
            onChange={(e) => setField("company_number", e.target.value)}
            placeholder="12345678"
            required
          />
        </label>
        <label>
          Company name
          <input
            value={form.company_name || ""}
            onChange={(e) => setField("company_name", e.target.value)}
            placeholder="Registered company name"
            required
          />
        </label>
        <label>
          Name in normal case (optional)
          <input
            value={form.normal_name || ""}
            onChange={(e) => setField("normal_name", e.target.value)}
            placeholder="e.g. MissionOpsAI Ltd"
          />
        </label>
        <label>
          Signatory
          <input
            value={form.signer_name || ""}
            onChange={(e) => setField("signer_name", e.target.value)}
            required
          />
        </label>
        <label>
          Role in the company
          <select
            value={form.signer_role || "director"}
            onChange={(e) => setField("signer_role", e.target.value)}
          >
            <option value="director">Director</option>
            <option value="authorised_signatory">Authorised signatory</option>
          </select>
        </label>
        <label>
          Email
          <input
            type="email"
            value={form.signer_email || ""}
            onChange={(e) => setField("signer_email", e.target.value)}
            required
          />
        </label>
      </form>

      {record ? (
        <>
          <section className="panel" style={{ marginTop: "1rem" }}>
            <h2>Companies House and sanctions</h2>
            <p className="muted">
              Fetches the first page of the incorporation certificate, each change of name and the latest registered office, plus current PSC notices, directors and a sanctions search.
            </p>
            {record.registry?.fetched_at ? (
              <p className="meta">
                {record.registry.legal_name} · {record.registry.status} · incorporated{" "}
                {record.registry.incorporated_on} · {record.registry.registered_office}
                {record.registry.sanctions ? (
                  <>
                    {" · sanctions "}
                    {record.registry.sanctions.hitCount ? (
                      `${record.registry.sanctions.hitCount} possible match`
                    ) : (
                      <strong style={{ color: "var(--ok)" }}>Clear</strong>
                    )}
                  </>
                ) : null}
              </p>
            ) : (
              <p className="meta">Not fetched yet.</p>
            )}
            {record.registry?.fetched_at ? (
              <ul className="audit-list">
                {(record.registry.previous_names || []).map((item) => (
                  <li key={`prev-${item.name}`}>
                    <strong>Previously {item.name}</strong>
                    <span>{item.period}</span>
                  </li>
                ))}
                {(record.registry.officers || []).map((officer) => (
                  <li key={`officer-${officer.name}-${officer.role}`}>
                    <strong>{officer.name}</strong>
                    <span>
                      {officer.role} · {officer.status}
                    </span>
                  </li>
                ))}
                {(record.registry.pscs || []).map((person) => (
                  <li key={`psc-${person.name}`}>
                    <strong>{person.name}</strong>
                    <span>
                      Person with significant control
                      {person.ceasedOn ? ` · ceased ${person.ceasedOn}` : ""}
                    </span>
                  </li>
                ))}
                {(record.registry.sanctions?.hits || []).map((hit) => (
                  <li key={`hit-${hit.uniqueId}`}>
                    <strong>Possible sanctions match: {hit.name}</strong>
                    <span>
                      {hit.regime} · matched on {hit.matchedOn.join(", ")}
                    </span>
                  </li>
                ))}
              </ul>
            ) : null}
            <button className="btn" type="button" disabled={Boolean(busy)} onClick={onFetch}>
              {busy === "fetch" ? "Fetching…" : "Fetch from Companies House"}
            </button>
            {fetchNote ? (
              <p className={fetchNote.startsWith("Fetched") || fetchNote.startsWith("Updated") || fetchNote.startsWith("Fetching") ? "meta" : "error"}>
                {fetchNote}
              </p>
            ) : null}
            {record.companiesHouseFiles?.length ? (
              <ul className="audit-list">
                {record.companiesHouseFiles.map((file) => (
                  <li key={file.id}>
                    <strong>{file.label}</strong>
                    <a href={api.partyFileUrl(record.id, file.id)} target="_blank" rel="noreferrer">
                      Open
                    </a>
                  </li>
                ))}
              </ul>
            ) : null}
          </section>
          <section className="panel form-grid" style={{ marginTop: "1rem" }}>
            <h2>Documents to add</h2>
            {record.uploads.map((item) => (
              <UploadRow key={item.key} partyId={record.id} item={item} disabled={Boolean(busy)} onUpload={onUpload} />
            ))}
          </section>
          {record.fourWayUploads?.length ? (
            <section className="panel form-grid" style={{ marginTop: "1rem" }}>
              <h2>On a 4-way</h2>
              <p className="muted">From this contractor’s Employers’ Liability policy.</p>
              {record.fourWayUploads.map((item) => (
                <UploadRow key={item.key} partyId={record.id} item={item} disabled={Boolean(busy)} onUpload={onUpload} />
              ))}
            </section>
          ) : null}
          {details ? <PayeInsurance record={record} value={details} onChange={setDetails} /> : null}
          <section className="panel form-grid" style={{ marginTop: "1rem" }}>
            <h2>Signing</h2>
            <p className="muted">
              Applied to each contract for {record.signer_name} when it is sent, dated that day. The director ID is
              bound into the signed contract, not the pack.
            </p>
            <SavedSignature
              partyId={record.id}
              signerName={record.signer_name}
              signature={record.signature}
              onSaved={setRecord}
            />
            {record.signingUploads.map((item) => (
              <UploadRow key={item.key} partyId={record.id} item={item} disabled={Boolean(busy)} onUpload={onUpload} />
            ))}
          </section>
        </>
      ) : null}
      <SaveProgressBar dirty={formDirty || detailsDirty} saving={busy === "save"} onSave={onSaveProgress} />
    </div>
  );
}

function isImageFile(file) {
  const mime = String(file?.mime || "").toLowerCase();
  const name = String(file?.original_name || "");
  return mime.startsWith("image/") || /\.(png|jpe?g|webp|gif)$/i.test(name);
}

function isPdfFile(file) {
  const mime = String(file?.mime || "").toLowerCase();
  const name = String(file?.original_name || "").toLowerCase();
  return mime.includes("pdf") || name.endsWith(".pdf");
}

function UploadRow({ partyId, item, disabled, onUpload }) {
  const inputRef = useRef(null);
  const file = item.file;
  const previewUrl = file ? api.partyFileUrl(partyId, file.id) : "";
  return (
    <div className="doc-upload">
      <strong>
        {item.label}{" "}
        <span className={`badge ${file ? "completed" : "draft"}`}>{file ? "on file" : "needed"}</span>
      </strong>
      {file && isImageFile(file) ? (
        <img className="doc-upload-thumb" src={previewUrl} alt={file.original_name || item.label} />
      ) : null}
      {file && isPdfFile(file) ? (
        <div className="doc-upload-pdf">
          <iframe
            title={file.original_name || item.label}
            src={`${previewUrl}#toolbar=0&navpanes=0&scrollbar=0&view=FitH`}
          />
        </div>
      ) : null}
      {file ? <p className="meta">{file.original_name}</p> : null}
      <div>
        <button
          type="button"
          className={file ? "btn secondary" : "btn"}
          disabled={disabled}
          onClick={() => inputRef.current?.click()}
        >
          {file ? "Replace" : "Upload"}
        </button>
        {file && previewUrl ? (
          <a className="btn secondary" href={previewUrl} target="_blank" rel="noreferrer" style={{ marginLeft: "0.5rem" }}>
            Open
          </a>
        ) : null}
      </div>
      <input
        ref={inputRef}
        className="file-slot-input"
        type="file"
        accept=".pdf,.png,.jpg,.jpeg"
        aria-label={`${file ? "Replace" : "Upload"} ${item.label}`}
        disabled={disabled}
        onChange={(e) => {
          const next = e.target.files?.[0];
          e.target.value = "";
          if (next) onUpload(item.key, next);
        }}
      />
    </div>
  );
}

function formFrom(data) {
  return {
    company_name: data.company_name || "",
    normal_name: data.normal_name || "",
    company_number: data.company_number || "",
    signer_name: data.signer_name || "",
    signer_role: data.signer_role || "director",
    signer_email: data.signer_email || "",
    entity_id: data.entity_id || "",
  };
}

function detailsFrom(record) {
  return {
    payeReference: record.paye_reference || "",
    insurance: Object.fromEntries(
      (record.insurance || []).map((policy) => [
        policy.key,
        {
          insurer: policy.insurer,
          policyNumber: policy.policyNumber,
          cover: policy.cover == null ? "" : String(policy.cover),
          expiresOn: policy.expiresOn,
        },
      ])
    ),
  };
}

function PayeInsurance({ record, value: form, onChange }) {
  const setPolicy = (key, field) => (e) =>
    onChange({
      ...form,
      insurance: { ...form.insurance, [key]: { ...form.insurance[key], [field]: e.target.value } },
    });

  return (
    <section className="panel form-grid" style={{ marginTop: "1rem" }}>
      <h2>{record.insurance?.length ? "PAYE and insurance" : "PAYE reference"}</h2>
      <label>
        PAYE reference
        <input
          value={form.payeReference}
          onChange={(e) => onChange({ ...form, payeReference: e.target.value })}
          placeholder="123/AB45678"
        />
      </label>
      <p className="muted">Needed when this company employs the workers.</p>
      {(record.insurance || []).map((policy) => {
        const value = form.insurance[policy.key] || {};
        return (
          <div key={policy.key}>
            <strong>{policy.label}</strong>
            <div className="signer-row">
              <label>
                Insurer
                <input value={value.insurer || ""} onChange={setPolicy(policy.key, "insurer")} />
              </label>
              <label>
                Policy number
                <input value={value.policyNumber || ""} onChange={setPolicy(policy.key, "policyNumber")} />
              </label>
            </div>
            <div className="signer-row">
              <label>
                Cover (£)
                <input
                  inputMode="numeric"
                  value={value.cover || ""}
                  onChange={setPolicy(policy.key, "cover")}
                  placeholder={policy.key === "el" ? "5000000" : ""}
                />
              </label>
              <label>
                Expiry
                <input type="date" value={value.expiresOn || ""} onChange={setPolicy(policy.key, "expiresOn")} />
              </label>
            </div>
          </div>
        );
      })}
    </section>
  );
}
