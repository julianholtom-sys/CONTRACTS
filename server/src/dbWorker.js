import { parentPort, workerData } from "node:worker_threads";
import { execSql, querySql, sql } from "./sql.js";

const { port, shared } = workerData;
const sync = new Int32Array(shared);

function safe(error) {
  const secret = process.env.DATABASE_URL || "";
  let message = error?.message || "database error";
  if (secret) message = message.split(secret).join("[redacted]");
  return message;
}

function reply(message) {
  port.postMessage(message);
  Atomics.store(sync, 0, 1);
  Atomics.notify(sync, 0);
}

function rowsOf(value) {
  return (value || []).map((row) => {
    const out = {};
    for (const [key, cell] of Object.entries(row)) {
      out[key] = cell instanceof Uint8Array && !Buffer.isBuffer(cell) ? Buffer.from(cell) : cell;
    }
    return out;
  });
}

try {
  await sql("select 1 as ok");
  reply({ ready: true });
} catch (error) {
  reply({ ready: false, error: safe(error) });
}

parentPort.on("message", async (msg) => {
  try {
    if (msg.op === "exec") {
      await execSql(msg.text);
      reply({ result: { changes: 0 } });
      return;
    }
    if (msg.op === "query") {
      const result = await querySql(msg.text, msg.params || []);
      reply({ result: { rows: rowsOf(result.rows), changes: result.changes || 0 } });
      return;
    }
    reply({ error: "Unknown database operation" });
  } catch (error) {
    reply({ error: safe(error) });
  }
});
