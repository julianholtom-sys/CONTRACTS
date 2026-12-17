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
