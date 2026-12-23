import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { api } from "../api.js";
import { emptyParty } from "../PartyFields.jsx";
import ConfirmDialog from "../ConfirmDialog.jsx";
import SaveProgressBar from "../SaveProgressBar.jsx";
import SavedSignature from "../SavedSignature.jsx";
import FileThumb from "../FileThumb.jsx";
import { EmptyState, ErrorState, LoadingState, matchesQuery, PageHeader, SearchField, StatusBadge } from "../ui.jsx";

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
  client: {
    title: "Clients",
    one: "Client",
    path: "/clients",
    intro: "A client appears here when a contract is started. Open the record for the details and documents they submitted when they signed.",
  },
};

export default function PartyRecords({ kind }) {
  const { id } = useParams();
  const copy = COPY[kind];
  if (!id) return <PartyList kind={kind} copy={copy} />;
  if (kind === "client") return <ClientRecord id={id} copy={copy} />;
  return <PartyEditor kind={kind} copy={copy} id={id} />;
}

function PartyList({ kind, copy }) {
  const [rows, setRows] = useState([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [pending, setPending] = useState(null);
  const [busy, setBusy] = useState(false);
  const [query, setQuery] = useState("");

  useEffect(() => {
    setLoading(true);
    setQuery("");
    api
      .parties(kind)
      .then(setRows)
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false));
  }, [kind]);

  const visible = rows.filter((row) =>
    matchesQuery(query, row.company_name, row.company_number, row.signer_name, row.broker_name)
  );
  const groups = [];
  for (const row of visible) {
    const name = kind === "contractor" || kind === "supplier" ? row.broker_name || "No broker" : "";
    const group = groups.find((item) => item.name === name);
    if (group) group.rows.push(row);
    else groups.push({ name, rows: [row] });
  }

  return (
    <div>
      <PageHeader
        title={copy.title}
        lede={copy.intro}
        action={
          kind === "client" ? null : (
            <Link className="btn" to={`${copy.path}/new`}>
              Add {copy.one.toLowerCase()}
            </Link>
          )
        }
      />
      <ErrorState>{error}</ErrorState>
      {loading ? <LoadingState>{`Loading ${copy.title.toLowerCase()}…`}</LoadingState> : null}
      {!loading && !error && rows.length === 0 ? (
        <EmptyState title={`No ${copy.title.toLowerCase()} yet`}>
          {kind === "client" ? "A client appears here when a contract is started." : `Add a ${copy.one.toLowerCase()} when you are ready.`}
        </EmptyState>
      ) : null}
      {!loading && rows.length > 0 ? (
        <SearchField
          value={query}
          onChange={setQuery}
          label={`Search ${copy.title.toLowerCase()}`}
          placeholder="Name, company number or signatory"
        />
      ) : null}
      {!loading && rows.length > 0 && visible.length === 0 ? (
        <EmptyState title={`No matching ${copy.title.toLowerCase()}`}>Try a name, company number or signatory.</EmptyState>
      ) : null}
      {!loading && visible.length > 0 ? groups.map((group) => (
        <div key={group.name || "all"} className="envelope-list">
          {group.name ? <h2>{group.name}</h2> : null}
          {group.rows.map((row) => (
            <article className="envelope-row" key={row.id}>
              <Link to={`${copy.path}/${row.id}`} className="envelope-row-main">
                <h3>
                  {row.company_name}
                  {row.is_sample ? " (sample)" : ""}
                </h3>
                <div className="meta">
                  {row.company_number || "No company number"} · {row.signer_name}
                </div>
                <StatusBadge status={(kind === "client" ? row.uploadsComplete : !(row.missingUploads || []).length) ? "completed" : "sent"}>
                  {kind === "client"
                    ? row.uploadsComplete
                      ? "Documents on file"
                      : "Waiting for the client"
                    : (row.missingUploads || []).length
                      ? `Still needed: ${(row.missingUploads || []).join(", ")}`
                      : "Documents on file"}
                </StatusBadge>
              </Link>
              <div className="envelope-row-actions">
                <button className="btn danger" type="button" onClick={() => setPending(row)}>
                  Delete
                </button>
              </div>
            </article>
          ))}
        </div>
      )) : null}
      {pending ? (
        <ConfirmDialog
          title="Are you sure?"
          message={`Delete ${pending.company_name}? It will leave the ${copy.title.toLowerCase()} list. Contracts already issued stay on file.`}
          confirmLabel={`Yes, delete ${copy.one.toLowerCase()}`}
          busy={busy}
          onCancel={() => (busy ? null : setPending(null))}
          onConfirm={async () => {
            setBusy(true);
            setError("");
            try {
              await api.deleteParty(pending.id);
              setRows((current) => current.filter((row) => row.id !== pending.id));
              setPending(null);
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

function ClientRecord({ id, copy }) {
  const navigate = useNavigate();
  const [record, setRecord] = useState(null);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api
      .party(id)
      .then(setRecord)
      .catch((err) => setError(err.message));
  }, [id]);

  if (error && !record) return <ErrorState>{error}</ErrorState>;
  if (!record) return <LoadingState>Loading client…</LoadingState>;

  return (
    <div>
      <section className="hero-panel">
        <h1>{record.company_name || copy.one}</h1>
        <p>{copy.intro}</p>
      </section>
      <div className="toolbar">
        <Link className="btn secondary" to={copy.path}>
          All clients
        </Link>
        <button className="btn danger" type="button" disabled={busy} onClick={() => setPending(true)}>
          Delete client
        </button>
      </div>
      <ErrorState>{error}</ErrorState>
      <section className="panel form-grid">
        <h2>Details</h2>
        <p className="meta">
          {record.company_number || "No company number"}
          {record.registered_office ? ` · ${record.registered_office}` : ""}
        </p>
        <p className="meta">
          {record.signer_name} · {record.signer_role_label} · {record.signer_email}
        </p>
      </section>
      <section className="panel" style={{ marginTop: "1rem" }}>
        <h2>Contracts</h2>
        {(record.contracts || []).length === 0 ? (
          <p className="muted">This client is not on a contract yet.</p>
        ) : (
          <ul className="audit-list">
            {record.contracts.map((contract) => (
              <li key={contract.id}>
                <strong>
                  {contract.broker_name || "Broker"}
                  {contract.contract_type_label ? ` · ${contract.contract_type_label}` : ""}
                </strong>
                <span>
                  {contract.next_step || contract.status}
                  {contract.signed_on ? ` · signed ${contract.signed_on}` : ""}
                  {" · "}
                  <Link to={`/envelopes/${contract.id}`}>Open contract</Link>
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
      {(record.contracts || []).length === 0 ? null : (
        record.contracts.map((contract) => (
          <section className="panel" key={contract.id} style={{ marginTop: "1rem" }}>
            <h2>
              {contract.broker_name || "Contract"}
              {contract.contract_type_label ? ` · ${contract.contract_type_label}` : ""}
            </h2>
            <p className="meta">
              {contract.next_step || contract.status}
              {contract.company_name ? ` · ${contract.company_name}` : ""}
              {contract.company_number ? ` · ${contract.company_number}` : ""}
              {contract.registered_office ? ` · ${contract.registered_office}` : ""}
              {contract.signer_name ? ` · ${contract.signer_name}` : ""}
              {contract.signed_on ? ` · signed ${contract.signed_on}` : ""}
            </p>
            <Link to={`/envelopes/${contract.id}`}>Open contract</Link>
            {contract.fields?.length ? (
              <ul className="audit-list">
                {contract.fields.map((field) => (
                  <li key={`${contract.id}-${field.label}-${field.value}`}>
                    <strong>{field.label}</strong>
                    <span>{field.value}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="meta">No details filled in yet.</p>
            )}
            <ul className="asset-library fetched-files">
              {contract.documents.map((item) => (
                <li key={item.key}>
                  <strong>{item.label}</strong>
                  {item.file ? (
                    <FileThumb
                      src={api.submittedFileUrl(record.id, item.file.id)}
                      mime={item.file.mime}
                      name={item.file.original_name}
                      title={item.label}
                    />
                  ) : (
                    <p className="meta">Not submitted yet.</p>
                  )}
                </li>
              ))}
            </ul>
          </section>
        ))
      )}
      {pending ? (
        <ConfirmDialog
          title="Are you sure?"
          message={`Delete ${record.company_name}? It will leave the clients list. Contracts already issued stay on file.`}
          confirmLabel="Yes, delete client"
          busy={busy}
          onCancel={() => (busy ? null : setPending(false))}
          onConfirm={async () => {
            setBusy(true);
            setError("");
            try {
              await api.deleteParty(record.id);
              navigate(copy.path);
            } catch (err) {
              setError(err.message);
              setBusy(false);
            }
          }}
        />
      ) : null}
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
  const [busy, setBusy] = useState("");
  const [removing, setRemoving] = useState(null);
  const [pendingRecord, setPendingRecord] = useState(false);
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
    setNotice("Fetching Companies House and the UK Sanctions List…");
    try {
      const saved = await api.fetchPartyRegistry(record.id);
      setRecord(saved);
      setForm((current) => ({
        ...current,
        company_name: saved.company_name,
        company_number: saved.company_number,
      }));
      setNotice(
        saved.registry?.error
          ? `Fetched with a warning: ${saved.registry.error}`
          : "Updated."
      );
    } catch (err) {
      setNotice("");
      setError(err.message);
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

  async function onReplaceUpload(existingId, key, file) {
    setBusy(existingId);
    setError("");
    try {
      await api.deletePartyFile(record.id, existingId);
      setRecord(await api.uploadPartyFile(record.id, key, file));
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy("");
    }
  }

  async function onRemoveFile(file) {
    setBusy(file.id);
    setError("");
    try {
      setRecord(await api.deletePartyFile(record.id, file.id));
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy("");
      setRemoving(null);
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
        {record ? (
          <button className="btn danger" type="button" disabled={Boolean(busy)} onClick={() => setPendingRecord(true)}>
            Delete {copy.one.toLowerCase()}
          </button>
        ) : null}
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
              Fetches the incorporation, name changes, latest registered office, current PSC notices, directors and a sanctions search.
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
            {record.companiesHouseFiles?.length ? (
              <ul className="asset-library fetched-files">
                {record.companiesHouseFiles.map((file) => {
                  const href = api.partyFileUrl(record.id, file.id);
                  return (
                    <li key={file.id}>
                      <FileThumb
                        src={href}
                        mime={file.mime}
                        name={file.original_name}
                        title={`${file.label} preview`}
                        actions={
                          <button
                            type="button"
                            className="btn danger"
                            disabled={Boolean(busy)}
                            onClick={() => setRemoving(file)}
                          >
                            Delete
                          </button>
                        }
                      />
                      <strong>{file.label}</strong>
                    </li>
                  );
                })}
              </ul>
            ) : null}
          </section>
          {record.kind === "contractor" ? (
            <section className="panel" style={{ marginTop: "1rem" }}>
              <h2>Chain map</h2>
              <div className="pack-files">
                <div className="upload-file">
                  <FileThumb
                    src={api.contractorChainMapUrl(record.id)}
                    mime="application/pdf"
                    name="chain-map.pdf"
                    title="Chain map"
                  />
                  <p className="meta">Drawn from this contractor and its broker. The client is named when a contract is started.</p>
                </div>
              </div>
            </section>
          ) : null}
          <section className="panel form-grid" style={{ marginTop: "1rem" }}>
            <h2>Documents to add</h2>
            {record.uploads.filter((item) => item.key !== "payroll_chain" || item.file).map((item) => (
              <UploadRow
                key={item.key}
                partyId={record.id}
                item={item}
                disabled={Boolean(busy)}
                onUpload={onUpload}
                onReplace={onReplaceUpload}
                onRemove={setRemoving}
              />
            ))}
          </section>
          {record.fourWayUploads?.length ? (
            <section className="panel form-grid" style={{ marginTop: "1rem" }}>
              <h2>On a 4-way</h2>
              <p className="muted">From this contractor’s Employers’ Liability policy.</p>
              {record.fourWayUploads.map((item) => (
                <UploadRow
                  key={item.key}
                  partyId={record.id}
                  item={item}
                  disabled={Boolean(busy)}
                  onUpload={onUpload}
                  onReplace={onReplaceUpload}
                  onRemove={setRemoving}
                />
              ))}
            </section>
          ) : null}
          {details ? <PayeInsurance record={record} value={details} onChange={setDetails} /> : null}
          <section className="panel form-grid" style={{ marginTop: "1rem" }}>
            <h2>Signing</h2>
            <p className="muted">
              Applied to each contract for {record.signer_name} when it is sent, dated that day. An uploaded image is
              kept as soon as you choose it. A typed signature is kept when you press Save signature. The director ID
              is bound into the signed contract, not the pack.
            </p>
            <SavedSignature
              partyId={record.id}
              signerName={record.signer_name}
              signature={record.signature}
              onSaved={setRecord}
            />
            {record.signingUploads.map((item) => (
              <UploadRow
                key={item.key}
                partyId={record.id}
                item={item}
                disabled={Boolean(busy)}
                onUpload={onUpload}
                onReplace={onReplaceUpload}
                onRemove={setRemoving}
              />
            ))}
          </section>
        </>
      ) : null}
      <SaveProgressBar dirty={formDirty || detailsDirty} saving={busy === "save"} onSave={onSaveProgress} />
      {removing ? (
        <ConfirmDialog
          title="Are you sure?"
          message={`Delete ${
            removing.source === "companies_house"
              ? removing.label || "this file"
              : removing.original_name || removing.label || "this file"
          }?`}
          confirmLabel="Yes, delete"
          busy={busy === removing.id}
          busyLabel="Deleting…"
          onCancel={() => (busy ? null : setRemoving(null))}
          onConfirm={() => onRemoveFile(removing)}
        />
      ) : null}
      {pendingRecord && record ? (
        <ConfirmDialog
          title="Are you sure?"
          message={`Delete ${record.company_name || copy.one}? It will leave the ${copy.title.toLowerCase()} list. Contracts already issued stay on file.`}
          confirmLabel={`Yes, delete ${copy.one.toLowerCase()}`}
          busy={busy === "delete"}
          onCancel={() => (busy ? null : setPendingRecord(false))}
          onConfirm={async () => {
            setBusy("delete");
            setError("");
            try {
              await api.deleteParty(record.id);
              navigate(copy.path);
            } catch (err) {
              setError(err.message);
              setBusy("");
            }
          }}
        />
      ) : null}
    </div>
  );
}

function UploadRow({ partyId, item, disabled, onUpload, onReplace, onRemove }) {
  const replaceRef = useRef(null);
  const replaceId = useRef("");
  const files = item.many ? item.files || [] : item.file ? [item.file] : [];
  const held = files.length;
  const done = item.many ? item.complete : Boolean(item.file);

  function pickReplacement(file) {
    replaceId.current = file.id;
    replaceRef.current?.click();
  }

  return (
    <div>
      <strong>
        {item.label}{" "}
        <span className={`badge ${done ? "completed" : "draft"}`}>{done ? "on file" : "needed"}</span>
      </strong>
      {item.many ? <p className="muted">One file can hold every policy.</p> : null}
      {files.map((file) => (
        <div key={file.id} className="upload-file">
          <FileThumb
            src={api.partyFileUrl(partyId, file.id)}
            mime={file.mime}
            name={file.original_name}
            title={file.original_name || item.label}
            actions={
              onRemove ? (
                <>
                  <button type="button" className="btn secondary" disabled={disabled} onClick={() => pickReplacement(file)}>
                    Replace
                  </button>
                  <button type="button" className="btn danger" disabled={disabled} onClick={() => onRemove(file)}>
                    Delete
                  </button>
                </>
              ) : null
            }
          />
          <p className="meta">
            {file.original_name}
            {file.finding ? ` — ${file.finding}` : ""}
          </p>
        </div>
      ))}
      {item.statement ? <p className="meta">{item.statement}</p> : null}
      {held ? (
        <input
          ref={replaceRef}
          className="file-slot-input"
          type="file"
          accept=".pdf,.png,.jpg,.jpeg"
          aria-hidden="true"
          tabIndex={-1}
          disabled={disabled}
          onChange={(e) => {
            const picked = e.target.files?.[0];
            const existingId = replaceId.current;
            e.target.value = "";
            if (!picked) return;
            if (item.many) onReplace?.(existingId, item.key, picked);
            else onUpload(item.key, picked);
          }}
        />
      ) : (
        <label className="muted">
          Upload
          <input
            type="file"
            accept=".pdf,.png,.jpg,.jpeg"
            aria-label={`Upload ${item.label}`}
            disabled={disabled}
            onChange={(e) => {
              const picked = e.target.files?.[0];
              e.target.value = "";
              if (picked) onUpload(item.key, picked);
            }}
          />
        </label>
      )}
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
  return { payeReference: record.paye_reference || "" };
}

function ukDate(iso) {
  const match = String(iso || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return match ? `${match[3]}/${match[2]}/${match[1]}` : "";
}

function policyLine(policy) {
  const bits = [];
  if (policy.insurer) bits.push(policy.insurer);
  if (policy.policyNumber) bits.push(`policy ${policy.policyNumber}`);
  if (policy.cover != null) bits.push(`£${Number(policy.cover).toLocaleString("en-GB")}`);
  if (policy.continuous) bits.push(policy.startedOn ? `continuous from ${ukDate(policy.startedOn)}` : "continuous until cancelled");
  else if (policy.expiresOn) bits.push(`expires ${ukDate(policy.expiresOn)}`);
  return bits.join(", ");
}

function PayeInsurance({ record, value: form, onChange }) {
  const policies = (record.insurance || []).filter((policy) => policyLine(policy));
  return (
    <section className="panel form-grid" style={{ marginTop: "1rem" }}>
      <h2>{record.insurance?.length ? "PAYE and insurance" : "PAYE reference"}</h2>
      {record.paye_reference ? (
        <p>
          <strong>PAYE reference</strong> {record.paye_reference}
        </p>
      ) : (
        <label>
          PAYE reference
          <input
            value={form.payeReference}
            onChange={(e) => onChange({ ...form, payeReference: e.target.value })}
            placeholder="123/AB45678"
          />
        </label>
      )}
      <p className="muted">
        {record.paye_reference
          ? "Read from the insurance file. This is the HMRC employer reference."
          : "The HMRC employer reference. It is filled from the insurance file when that file includes it."}
      </p>
      {policies.map((policy) => (
        <p key={policy.key}>
          <strong>{policy.label}</strong> {policyLine(policy)}
        </p>
      ))}
      {record.insurance?.length ? (
        <p className="muted">Read from the insurance file. These fill the due diligence pack and the contract.</p>
      ) : null}
    </section>
  );
}
