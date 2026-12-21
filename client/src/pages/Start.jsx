import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../api.js";

function CardIcon({ primary }) {
  return (
    <span className={`home-icon${primary ? " is-primary" : ""}`} aria-hidden="true">
      <svg viewBox="0 0 24 24" width="20" height="20">
        {primary ? (
          <path d="M6 4.5h8.2L19 9.2V19.5H6zM14 4.5V9.2h5M8.5 13h7M8.5 16.2h5" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" strokeLinecap="round" />
        ) : (
          <path d="M5 6.5h14v3H5zM5 12h14v6.5H5zM8 15.2h5" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" strokeLinecap="round" />
        )}
      </svg>
    </span>
  );
}

export default function Start() {
  const [counts, setCounts] = useState(null);

  useEffect(() => {
    let alive = true;
    api
      .listEnvelopes()
      .then((rows) => {
        if (!alive) return;
        setCounts({
          inProgress: rows.filter((row) => row.status !== "completed").length,
          waiting: rows.filter((row) => row.waiting_on_client).length,
          completed: rows.filter((row) => row.status === "completed").length,
        });
      })
      .catch(() => {
        if (alive) setCounts({ inProgress: 0, waiting: 0, completed: 0 });
      });
    return () => {
      alive = false;
    };
  }, []);

  return (
    <div className="home-screen">
      <section className="hero-panel">
        <h1 className="home-title">What are you doing?</h1>
        <p>Start with one choice. The rest of the contract is asked one step at a time.</p>
      </section>
      <div className="home-grid">
        <Link className="home-card home-card-primary" to="/new?from=new">
          <CardIcon primary />
          <strong>Sending a new contract</strong>
          <span>Choose the broker, the contract, then who else signs.</span>
          <span className="home-card-foot">
            Start a new contract
            <span aria-hidden="true">→</span>
          </span>
        </Link>
        <Link className="home-card home-card-secondary" to="/new?from=library">
          <CardIcon />
          <strong>Working from the library</strong>
          <span>Use a broker and contractor you have already saved.</span>
          <span className="home-card-foot">
            Open the library
            <span aria-hidden="true">→</span>
          </span>
        </Link>
      </div>
      <section className="glance" aria-label="At a glance">
        <h2>At a glance</h2>
        <div className="glance-row">
          <Link to="/contracts">
            <span className="glance-count">{counts ? counts.inProgress : "–"}</span>
            Contracts in progress
          </Link>
          <Link to="/contracts#waiting">
            <span className="glance-count">{counts ? counts.waiting : "–"}</span>
            Waiting on a signature
          </Link>
          <Link to="/contracts#completed">
            <span className="glance-count">{counts ? counts.completed : "–"}</span>
            Completed contracts
          </Link>
        </div>
      </section>
    </div>
  );
}
