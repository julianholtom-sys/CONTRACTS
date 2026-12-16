const TLS_MODES = new Set(["require", "verify-ca", "verify-full"]);

function chosenUrl() {
  return (process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL || "").trim();
}

function sslMode(url) {
  const query = String(url).split("?")[1] || "";
  return (new URLSearchParams(query.split("#")[0]).get("sslmode") || "").toLowerCase();
}

export function databaseUrl() {
  const url = chosenUrl();
  if (!url) throw new Error("DATABASE_URL is not set");
  if (!TLS_MODES.has(sslMode(url))) {
    throw new Error("The database connection must use TLS (sslmode=require or stricter)");
  }
  return url;
}

export function maskedDatabaseHost() {
  const tail = databaseUrl().split("@").pop() || "";
  const host = tail.split("/")[0].split("?")[0].split(":")[0];
  const [first, ...rest] = host.split(".");
  const visible = first.length <= 4 ? "****" : `${first.slice(0, 2)}***${first.slice(-2)}`;
  return [visible, ...rest].filter(Boolean).join(".");
}

export function redactDatabaseUrl(message) {
  const secrets = [process.env.DATABASE_URL, process.env.DATABASE_URL_UNPOOLED]
    .map((value) => String(value || "").trim())
    .filter(Boolean);
  let text = String(message || "database error");
  for (const secret of secrets) text = text.split(secret).join("[redacted]");
  return text.replace(/postgres(?:ql)?:\/\/\S+/gi, "[redacted]");
}
