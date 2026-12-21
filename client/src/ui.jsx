export function PageHeader({ title, lede, action }) {
  return (
    <header className="page-header">
      <div>
        <h1>{title}</h1>
        {lede ? <p>{lede}</p> : null}
      </div>
      {action ? <div className="page-header-action">{action}</div> : null}
    </header>
  );
}

export function LoadingState({ children = "Loading…" }) {
  return (
    <p className="state state-loading" role="status">
      {children}
    </p>
  );
}

export function ErrorState({ children }) {
  if (!children) return null;
  return (
    <p className="state state-error" role="alert">
      {children}
    </p>
  );
}

export function EmptyState({ title, children }) {
  return (
    <div className="state state-empty">
      {title ? <strong>{title}</strong> : null}
      {children ? <p>{children}</p> : null}
    </div>
  );
}

export function StatusBadge({ status, children }) {
  const label = children || String(status || "").replaceAll("_", " ");
  return <span className={`badge${status ? ` ${status}` : ""}`}>{label}</span>;
}

export function formatWhen(value) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleString("en-GB", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function matchesQuery(query, ...parts) {
  const needle = String(query || "")
    .trim()
    .toLowerCase();
  if (!needle) return true;
  return parts.some((part) => String(part || "").toLowerCase().includes(needle));
}

export function SearchField({ value, onChange, label, placeholder }) {
  return (
    <label className="list-search">
      <span>{label}</span>
      <input type="search" value={value} onChange={(event) => onChange(event.target.value)} placeholder={placeholder} />
    </label>
  );
}
