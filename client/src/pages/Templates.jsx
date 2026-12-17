import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../api.js";
import BrokerContracts from "../BrokerContracts.jsx";
import { EmptyState, ErrorState, LoadingState, PageHeader } from "../ui.jsx";

const TYPE_FILTERS = [
  { key: "all", label: "All types" },
  { key: "three_lower", label: "3-way lower" },
  { key: "three_higher", label: "3-way higher" },
  { key: "four", label: "4-way" },
];

export default function Templates() {
  const [brokers, setBrokers] = useState([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [typeKey, setTypeKey] = useState("all");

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
        lede="Each broker has one front cover and one back cover, then a 3-way lower, a 3-way higher and a 4-way contract, and its own schedules. The covers already saved for the broker are shown here."
        action={
          <Link className="btn" to="/brokers/new">
            Add broker
          </Link>
        }
      />
      <div className="type-filter" role="radiogroup" aria-label="Contract type">
        {TYPE_FILTERS.map((item) => (
          <button
            key={item.key}
            type="button"
            role="radio"
            aria-checked={typeKey === item.key}
            onClick={() => setTypeKey(item.key)}
          >
            {item.label}
          </button>
        ))}
      </div>
      <ErrorState>{error}</ErrorState>
      {loading ? <LoadingState>Loading templates…</LoadingState> : null}
      {!loading && !error && brokers.length === 0 ? (
        <EmptyState title="No templates yet">Add a broker, then upload that broker’s contracts.</EmptyState>
      ) : null}

      {brokers.map((broker) => (
        <div key={broker.id} id={`broker-${broker.id}`} style={{ marginBottom: "1.25rem" }}>
          <BrokerContracts
            entityId={broker.id}
            brokerName={broker.display_name}
            heading={broker.display_name}
            typeKey={typeKey === "all" ? "" : typeKey}
          />
        </div>
      ))}
    </div>
  );
}
