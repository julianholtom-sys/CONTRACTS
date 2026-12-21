import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../api.js";
import ConfirmDialog from "../ConfirmDialog.jsx";
import { EmptyState, ErrorState, LoadingState, matchesQuery, PageHeader, SearchField } from "../ui.jsx";

export default function Companies() {
  const [companies, setCompanies] = useState([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState("");
  const [pending, setPending] = useState(null);
  const [query, setQuery] = useState("");

  function load() {
    setLoading(true);
    return api
      .listEntities()
      .then(setCompanies)
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false));
  }

  useEffect(() => {
    load();
  }, []);

  async function confirmDelete() {
    if (!pending) return;
    setBusyId(pending.id);
    setError("");
    try {
      await api.deleteEntity(pending.id);
      setPending(null);
      await load();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusyId("");
    }
  }

  return (
    <div>
      <PageHeader
        title="Brokers"
        lede="Each broker has company details, a brand SVG, and one front cover and one back cover."
        action={
          <Link className="btn" to="/brokers/new">
            Add broker
          </Link>
        }
      />
      <ErrorState>{error}</ErrorState>
      {loading ? <LoadingState>Loading brokers…</LoadingState> : null}
      {!loading && !error && companies.length === 0 ? (
        <EmptyState title="No brokers yet">Add a broker to keep its contracts and covers.</EmptyState>
      ) : null}
      {!loading && companies.length > 0 ? (
        <SearchField
          value={query}
          onChange={setQuery}
          label="Search brokers"
          placeholder="Name or company number"
        />
      ) : null}
      {!loading && companies.length > 0 && companies.filter((company) => matchesQuery(query, company.display_name, company.legal_name, company.company_number)).length === 0 ? (
        <EmptyState title="No matching brokers">Try a name or company number.</EmptyState>
      ) : null}
      {!loading && companies.length > 0 ? <div className="envelope-list">
        {companies.filter((company) => matchesQuery(query, company.display_name, company.legal_name, company.company_number)).map((company, i) => (
          <div
            key={company.id}
            className="envelope-row"
            style={{ animationDelay: `${Math.min(i, 8) * 0.04}s` }}
          >
            <Link to={`/brokers/${company.id}`} className="envelope-row-main broker-identity">
              <span className="broker-mark">
                {company.logo_id ? (
                  <img src={api.entityAssetUrl(company.id, company.logo_id)} alt="" />
                ) : (
                  <span>{(company.display_name || "?").trim().slice(0, 1)}</span>
                )}
              </span>
              <span className="broker-identity-text">
                <h3>{company.display_name}</h3>
                <div className="meta">
                  {company.legal_name} · {company.company_number}
                </div>
              </span>
            </Link>
            <div className="envelope-row-actions">
              <button
                type="button"
                className="btn danger"
                disabled={Boolean(busyId)}
                onClick={() => setPending(company)}
              >
                Delete
              </button>
            </div>
          </div>
        ))}
      </div> : null}
      {pending ? (
        <ConfirmDialog
          title="Are you sure?"
          message={`Delete ${pending.display_name}? It will leave the broker list. Existing contracts stay on file.`}
          confirmLabel="Yes, delete broker"
          busy={busyId === pending.id}
          onCancel={() => (busyId ? null : setPending(null))}
          onConfirm={confirmDelete}
        />
      ) : null}
    </div>
  );
}
