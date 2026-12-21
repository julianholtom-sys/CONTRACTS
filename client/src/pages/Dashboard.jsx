import { useEffect, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { api } from "../api.js";
import ConfirmDialog from "../ConfirmDialog.jsx";
import { EmptyState, ErrorState, LoadingState, PageHeader, StatusBadge } from "../ui.jsx";

function when(value) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleString("en-GB");
}

export default function Dashboard() {
  const location = useLocation();
  const showCompleted = location.hash === "#completed";
  const [envelopes, setEnvelopes] = useState([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [pendingDelete, setPendingDelete] = useState(null);
  const [busy, setBusy] = useState(false);
  const [reminded, setReminded] = useState("");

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

  return (
    <div>
      {showCompleted ? (
        <PageHeader
          title="Completed contracts"
          lede="Finished contracts kept in the app. Open one, download it, or delete it."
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

      {!showCompleted && !loading && !error && inProgress.length === 0 ? (
        <EmptyState title="No contracts in progress">Drafts and sent contracts will be listed here.</EmptyState>
      ) : null}
      {!showCompleted && !loading && inProgress.length > 0 ? (
        <div className="envelope-list">
          {inProgress.map((env) => (
            <article className="envelope-row" key={env.id}>
              <Link to={`/envelopes/${env.id}`} className="envelope-row-main">
                <h3>
                  {env.title || "Untitled"}{" "}
                  {env.is_sample ? <StatusBadge status="draft">Sample</StatusBadge> : null}
                </h3>
                <div className="meta">
                  {env.entity?.display_name || "Entity"} · {env.contract_type_label || `${env.party_count} parties`} ·{" "}
                  {when(env.created_at)}
                </div>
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

      {showCompleted && !loading && !error && completed.length === 0 ? (
        <EmptyState title="No completed contracts yet">Finished contracts are kept here.</EmptyState>
      ) : null}
      {showCompleted && !loading && completed.length > 0 ? (
        <div className="envelope-list">
          {completed.map((env) => (
            <article className="envelope-row" key={env.id}>
              <div className="envelope-row-main">
                <h3>{env.title || "Untitled"}</h3>
                <div className="meta">
                  {env.entity?.display_name || "Entity"} · {env.contract_type_label || `${env.party_count} parties`} ·{" "}
                  {when(env.completed_at || env.created_at)}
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
