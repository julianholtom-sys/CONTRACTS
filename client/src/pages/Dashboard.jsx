import { useEffect, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { api } from "../api.js";
import ConfirmDialog from "../ConfirmDialog.jsx";
import { EmptyState, ErrorState, formatWhen, LoadingState, matchesQuery, PageHeader, SearchField, StatusBadge } from "../ui.jsx";

export default function Dashboard() {
  const location = useLocation();
  const showCompleted = location.hash === "#completed";
  const showWaiting = location.hash === "#waiting";
  const [envelopes, setEnvelopes] = useState([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [pendingDelete, setPendingDelete] = useState(null);
  const [busy, setBusy] = useState(false);
  const [reminded, setReminded] = useState("");
  const [query, setQuery] = useState("");

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const data = await api.listEnvelopes();
        if (alive) setEnvelopes(data);
      } catch (err) {
        if (alive) setError(err.message);
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  const completed = envelopes.filter((env) => env.status === "completed");
  const inProgress = envelopes.filter((env) => env.status !== "completed");
  const waiting = envelopes.filter((env) => env.waiting_on_client);
  const listed = (showCompleted ? completed : showWaiting ? waiting : inProgress).filter((env) =>
    matchesQuery(query, env.title, env.client_name, env.contractor_name, env.entity?.display_name, env.contract_type_label, env.next_step)
  );

  async function sendReminder(env) {
    setBusy(true);
    setError("");
    setReminded("");
    try {
      await api.remindEnvelope(env.id);
      setReminded(env.id);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function confirmDelete() {
    if (!pendingDelete) return;
    setBusy(true);
    setError("");
    try {
      await api.deleteEnvelope(pendingDelete.id);
      setEnvelopes((rows) => rows.filter((row) => row.id !== pendingDelete.id));
      setPendingDelete(null);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  const emptyTitle = showCompleted
    ? "No completed contracts yet"
    : showWaiting
      ? "No contracts waiting on a signature"
      : "No contracts in progress";
  const emptyCopy = showCompleted
    ? "Finished contracts are kept here."
    : showWaiting
      ? "Issued contracts the client has not signed will be listed here."
      : "Drafts and sent contracts will be listed here.";
  const noMatch = !loading && !error && listed.length === 0 && (showCompleted ? completed : showWaiting ? waiting : inProgress).length > 0;

  return (
    <div>
      {showCompleted ? (
        <PageHeader
          title="Completed contracts"
          lede="Finished contracts kept in the app. Open one, download it, or delete it."
        />
      ) : showWaiting ? (
        <PageHeader
          title="Waiting on a signature"
          lede="Issued contracts the client has not signed yet."
          action={
            <Link className="btn" to="/">
              Start another
            </Link>
          }
        />
      ) : (
        <PageHeader
          title="Contracts in progress"
          lede="Drafts and contracts that have already been started."
          action={
            <Link className="btn" to="/">
              Start another
            </Link>
          }
        />
      )}

      <ErrorState>{error}</ErrorState>
      {loading ? <LoadingState>Loading contracts…</LoadingState> : null}

      {!loading && !error && (showCompleted ? completed : showWaiting ? waiting : inProgress).length > 0 ? (
        <SearchField
          value={query}
          onChange={setQuery}
          label="Search contracts"
          placeholder="Client, contractor, broker or type"
        />
      ) : null}

      {!loading && !error && listed.length === 0 && !noMatch ? <EmptyState title={emptyTitle}>{emptyCopy}</EmptyState> : null}
      {noMatch ? <EmptyState title="No matching contracts">Try a client, contractor, broker or type.</EmptyState> : null}

      {!showCompleted && !loading && listed.length > 0 ? (
        <div className="envelope-list">
          {listed.map((env) => (
            <article className="envelope-row" key={env.id}>
              <Link to={`/envelopes/${env.id}`} className="envelope-row-main">
                <h3>
                  {env.title || "Untitled"}{" "}
                  {env.is_sample ? <StatusBadge status="draft">Sample</StatusBadge> : null}
                </h3>
                <div className="meta">
                  {env.contractor_name ? `${env.contractor_name} · ` : ""}
                  {env.entity?.display_name || "Entity"} · {env.contract_type_label || `${env.party_count} parties`} ·{" "}
                  {formatWhen(env.created_at)}
                </div>
                {env.next_step ? <div className="meta">{env.next_step}</div> : null}
              </Link>
              <div className="envelope-row-actions">
                <StatusBadge status={env.status} />
                {env.status === "in_progress" ? (
                  <button
                    className="btn"
                    type="button"
                    disabled={busy}
                    onClick={() => sendReminder(env)}
                  >
                    {reminded === env.id ? "Reminder sent" : "Send reminder"}
                  </button>
                ) : null}
                <button className="btn danger" type="button" onClick={() => setPendingDelete(env)}>
                  Delete
                </button>
              </div>
            </article>
          ))}
        </div>
      ) : null}

      {showCompleted && !loading && listed.length > 0 ? (
        <div className="envelope-list">
          {listed.map((env) => (
            <article className="envelope-row" key={env.id}>
              <div className="envelope-row-main">
                <h3>{env.title || "Untitled"}</h3>
                <div className="meta">
                  {env.contractor_name ? `${env.contractor_name} · ` : ""}
                  {env.entity?.display_name || "Entity"} · {env.contract_type_label || `${env.party_count} parties`} ·{" "}
                  {formatWhen(env.completed_at || env.created_at)}
                </div>
              </div>
              <div className="envelope-row-actions">
                <Link className="btn secondary" to={`/envelopes/${env.id}`}>
                  View
                </Link>
                <a className="btn secondary" href={api.documentUrl(env.id, "completed")} target="_blank" rel="noreferrer">
                  Download
                </a>
                <button className="btn danger" type="button" onClick={() => setPendingDelete(env)}>
                  Delete
                </button>
              </div>
            </article>
          ))}
        </div>
      ) : null}

      {pendingDelete ? (
        <ConfirmDialog
          title="Are you sure?"
          message={`Delete “${pendingDelete.title || "Untitled"}”? It will be removed from the app.`}
          confirmLabel="Yes, delete"
          busy={busy}
          onCancel={() => (busy ? null : setPendingDelete(null))}
          onConfirm={confirmDelete}
        />
      ) : null}
    </div>
  );
}
