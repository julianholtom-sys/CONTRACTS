import { useEffect, useState } from "react";
import { api } from "../api.js";
import BrokerContracts from "../BrokerContracts.jsx";

export default function Templates() {
  const [brokers, setBrokers] = useState([]);
  const [error, setError] = useState("");

  useEffect(() => {
    api
      .bootstrap()
      .then((boot) => setBrokers(boot.entities || []))
      .catch((err) => setError(err.message));
  }, []);

  return (
    <div>
      <section className="hero-panel">
        <h1>Templates</h1>
        <p>Each broker has a 3-way lower, a 3-way higher and a 4-way contract, and its own schedules.</p>
      </section>
      {error ? <p className="error">{error}</p> : null}

      {brokers.map((broker) => (
        <div key={broker.id} id={`broker-${broker.id}`} style={{ marginBottom: "1.25rem" }}>
          <BrokerContracts entityId={broker.id} brokerName={broker.display_name} heading={broker.display_name} />
        </div>
      ))}
    </div>
  );
}
