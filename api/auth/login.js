async function readJson(req) {
  if (req.body && typeof req.body === "object") return req.body;
  if (typeof req.body === "string" && req.body.trim()) return JSON.parse(req.body);
  const chunks = [];
  for await (const chunk of req) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  const raw = Buffer.concat(chunks).toString("utf8").trim();
  return raw ? JSON.parse(raw) : {};
}

module.exports = async (req, res) => {
  if (req.method !== "POST") {
    res.status(405).json({ error: "Method not allowed" });
    return;
  }
  try {
    await import("../../server/src/index.js");
    const { login } = await import("../../server/src/auth.js");
    const body = await readJson(req);
    const result = login(body.email, body.password);
    res.setHeader("Set-Cookie", result.cookie);
    res.status(200).json({ user: result.user });
  } catch (err) {
    const message = err && err.message ? err.message : "Sign in failed";
    const status = message === "Email or password is wrong" ? 401 : 400;
    res.status(status).json({ error: message });
  }
};
