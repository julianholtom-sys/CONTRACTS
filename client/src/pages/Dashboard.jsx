import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../api.js";
import ConfirmDialog from "../ConfirmDialog.jsx";

function when(value) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleString("en-GB");
}

export default function Dashboard() {
  const [envelopes, setEnvelopes] = useState([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [pendingDelete, setPendingDelete] = useState(null);
  const [busy, setBusy] = useState(false);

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
      <section className="hero-panel">
        <h1>Contracts in progress</h1>
        <p>Drafts and contracts that have already been started.</p>
      </section>

      <div className="toolbar">
        <Link className="btn" to="/">
          Start another
        </Link>
      </div>

      {error ? <p className="error">{error}</p> : null}
      {loading ? <p className="muted">Loading…</p> : null}

      {!loading && inProgress.length === 0 ? (
        <div className="empty">No contracts in progress.</div>
      ) : (
        <div className="envelope-list">
          {inProgress.map((env, i) => (
            <Link
              key={env.id}
              to={`/envelopes/${env.id}`}
              className="envelope-row"
              style={{ animationDelay: `${Math.min(i, 8) * 0.04}s` }}
            >
              <div>
                <h3>
                  {env.title || "Untitled"}{" "}
                  {env.is_sample ? <span className="badge draft">Sample</span> : null}
                </h3>
                <div className="meta">
                  {env.entity?.display_name || "Entity"} · {env.contract_type_label || `${env.party_count} parties`} ·{" "}
                  {when(env.created_at)}
                </div>
              </div>
              <span className={`badge ${env.status}`}>{env.status}</span>
            </Link>
          ))}
        </div>
      )}

      <section className="hero-panel" id="completed" style={{ marginTop: "2rem" }}>
        <h1>Completed contracts</h1>
        <p>Finished contracts kept in the app. Open one, download it, or delete it.</p>
      </section>

      {!loading && completed.length === 0 ? (
        <div className="empty">No completed contracts yet.</div>
      ) : (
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
      )}

      {pendingDelete ? (
        <ConfirmDialog
          title="Are you sure?"
          message={`Delete the completed contract “${pendingDelete.title || "Untitled"}”? The copy kept in the app will be removed.`}
          confirmLabel="Yes, delete"
          busy={busy}
          onCancel={() => (busy ? null : setPendingDelete(null))}
          onConfirm={confirmDelete}
        />
      ) : null}
    </div>
  );
}
