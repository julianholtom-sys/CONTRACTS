import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { MessageChannel, Worker, receiveMessageOnPort } from "node:worker_threads";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const DATA_DIR = path.resolve(__dirname, "../data");

try {
  fs.mkdirSync(DATA_DIR, { recursive: true });
} catch {
  // The published filesystem is read-only. Records live in the database.
}

const { port1, port2 } = new MessageChannel();
const shared = new SharedArrayBuffer(4);
const sync = new Int32Array(shared);
const worker = new Worker(new URL("./dbWorker.js", import.meta.url), {
  execArgv: [],
  workerData: { shared, port: port2 },
  transferList: [port2],
});

function take() {
  const started = Date.now();
  while (Date.now() - started < 120000) {
    const received = receiveMessageOnPort(port1);
    if (received) {
      Atomics.store(sync, 0, 0);
      return received.message;
    }
    Atomics.wait(sync, 0, 0, 500);
  }
  throw new Error("The database took too long");
}

const ready = take();
if (!ready?.ready) throw new Error(ready?.error || "The database did not start");
worker.unref();

function call(message) {
  Atomics.store(sync, 0, 0);
  worker.postMessage(message);
  const response = take();
  if (response?.error) throw new Error(response.error);
  return response?.result;
}

function placeholders(sql) {
  let out = "";
  let index = 0;
  let number = 0;
  while (index < sql.length) {
    const char = sql[index];
    if (char === "'" || char === '"') {
      let end = index + 1;
      while (end < sql.length) {
        if (sql[end] === char) {
          if (sql[end + 1] === char) {
            end += 2;
            continue;
          }
          break;
        }
        end += 1;
      }
      out += sql.slice(index, end + 1);
      index = end + 1;
      continue;
    }
    if (char === "-" && sql[index + 1] === "-") {
      const end = sql.indexOf("\n", index);
      const stop = end === -1 ? sql.length : end;
      out += sql.slice(index, stop);
      index = stop;
      continue;
    }
    if (char === "?") {
      number += 1;
      out += `$${number}`;
      index += 1;
      continue;
    }
    out += char;
    index += 1;
  }
  return out;
}

function translate(sql) {
  let text = String(sql || "").trim();
  if (!text) return { skip: true, text: "" };
  if (/^pragma\b/i.test(text)) return { skip: true, text: "" };
  text = text.replace(/\bifnull\s*\(/gi, "COALESCE(");
  if (/^insert\s+or\s+ignore\s+into\b/i.test(text)) {
    text = text.replace(/^insert\s+or\s+ignore\s+into\b/i, "INSERT INTO").replace(/;\s*$/, "");
    text += " ON CONFLICT DO NOTHING";
  }
  return { skip: false, text: placeholders(text) };
}

function values(params) {
  return params.map((value) => (value === undefined ? null : value));
}

export function prepare(text) {
  const statement = translate(text);
  return {
    get(...params) {
      if (statement.skip) return undefined;
      const rows = call({ op: "query", text: statement.text, params: values(params) }).rows || [];
      return rows[0];
    },
    all(...params) {
      if (statement.skip) return [];
      return call({ op: "query", text: statement.text, params: values(params) }).rows || [];
    },
    run(...params) {
      if (statement.skip) return { changes: 0, lastInsertRowid: 0 };
      const result = call({ op: "query", text: statement.text, params: values(params) });
      const row = result.rows?.[0];
      return {
        changes: result.changes || 0,
        lastInsertRowid: Number(row?.id || 0),
      };
    },
  };
}

export function exec(text) {
  const statement = translate(text);
  if (statement.skip || !statement.text) return;
  call({ op: "exec", text: statement.text });
}

export const db = { prepare, exec };

export function sha256(input) {
  return createHash("sha256").update(input).digest("hex");
}

export function newId() {
  return randomBytes(16).toString("hex").replace(
    /^(.{8})(.{4})(.{4})(.{4})(.{12})$/,
    "$1-$2-$3-$4-$5"
  );
}

export function now() {
  return new Date().toISOString();
}

export function rowToObject(row) {
  if (!row) return null;
  return { ...row };
}

export function parseJson(value, fallback = null) {
  if (value == null || value === "") return fallback;
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}
