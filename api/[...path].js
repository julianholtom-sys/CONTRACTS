module.exports = async (req, res) => {
  const { app } = await import("../server/src/index.js");
  const url = req.url || "/";
  if (!url.startsWith("/api")) {
    const query = url.indexOf("?");
    const pathPart = query === -1 ? url : url.slice(0, query);
    const search = query === -1 ? "" : url.slice(query);
    const prefixed = pathPart.startsWith("/") ? pathPart : `/${pathPart}`;
    req.url = `/api${prefixed}${search}`;
  }
  return app(req, res);
};
