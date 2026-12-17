import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../api.js";
import BrokerContracts from "../BrokerContracts.jsx";
import { EmptyState, ErrorState, LoadingState, PageHeader } from "../ui.jsx";

export default function Templates() {
  const [brokers, setBrokers] = useState([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api
      .bootstrap()
      .then((boot) => setBrokers(boot.entities || []))
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false));
  }, []);

  return (
    <div>
      <PageHeader
        title="Contract templates"
        lede="Each broker has a 3-way lower, a 3-way higher and a 4-way contract, and its own schedules."
        action={
          <Link className="btn" to="/brokers/new">
            Add broker
          </Link>
        }
      />
      <ErrorState>{error}</ErrorState>
      {loading ? <LoadingState>Loading templates…</LoadingState> : null}
      {!loading && !error && brokers.length === 0 ? (
        <EmptyState title="No templates yet">Add a broker, then upload that broker’s contracts.</EmptyState>
      ) : null}

      {brokers.map((broker) => (
        <div key={broker.id} id={`broker-${broker.id}`} style={{ marginBottom: "1.25rem" }}>
          <BrokerContracts entityId={broker.id} brokerName={broker.display_name} heading={broker.display_name} />
        </div>
      ))}
    </div>
  );
}
