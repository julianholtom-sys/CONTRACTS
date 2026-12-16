function apiRequestUrl(req, forcedPath) {
  if (forcedPath) {
    const search = searchOf(req.url || "");
    return stripTrailing(forcedPath) + search;
  }
  const fromQuery = pathFromQuery(req.query && req.query.path);
  let raw = String((req && (req.originalUrl || req.url)) || "/");
  if (/^https?:\/\//i.test(raw)) {
    const parsed = new URL(raw);
    raw = parsed.pathname + parsed.search;
  }
  const search = searchOf(raw);
  let path = stripTrailing(raw.slice(0, raw.length - search.length) || "/");
  if (!path.startsWith("/")) path = `/${path}`;
  if (fromQuery && (path === "/" || path === "/api")) path = fromQuery;
  if (!/^\/api(\/|$)/i.test(path)) path = `/api${path}`;
  path = path.replace(/^\/api\/api\//i, "/api/");
  return path + search;
}

function searchOf(raw) {
  const query = String(raw || "").indexOf("?");
  return query === -1 ? "" : String(raw).slice(query);
}

function stripTrailing(path) {
  const value = String(path || "/");
  if (value.length > 1 && value.endsWith("/")) return value.replace(/\/+$/, "");
  return value || "/";
}

function pathFromQuery(value) {
  const parts = Array.isArray(value) ? value : value ? [value] : [];
  const cleaned = parts.map((part) => String(part || "").replace(/^\/+|\/+$/g, "")).filter(Boolean);
  if (!cleaned.length) return "";
  return `/api/${cleaned.join("/")}`;
}

async function invokeApp(req, res, forcedPath) {
  const { app } = await import("../server/src/index.js");
  const url = apiRequestUrl(req, forcedPath);
  req.url = url;
  if ("originalUrl" in req) req.originalUrl = url;
  await new Promise((resolve, reject) => {
    res.once("finish", resolve);
    res.once("error", reject);
    app(req, res);
  });
}

module.exports = { apiRequestUrl, invokeApp };
