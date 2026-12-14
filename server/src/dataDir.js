import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/** The folder next to the server code. Used on the Windows PC, where the disk already lasts. */
export const BUNDLED_DATA_DIR = path.resolve(__dirname, "../data");

/**
 * Cursor mounts this for the signed-in user and keeps it across a new app start.
 * A fresh checkout does not contain server/data, so uploads live here instead.
 */
const USER_STORE = "/cursor/stores/user";

const KEPT = ["attest.sqlite", "attest.sqlite-wal", "attest.sqlite-shm", "initial-admin.txt", "files", "sanctions"];

function copyMissing(from, to) {
  if (!fs.existsSync(from) || fs.existsSync(to)) return;
  fs.cpSync(from, to, { recursive: true });
}

/**
 * One data folder for this app.
 * On Cursor that folder is the user store, so a restart still has the documents.
 * The first start copies whatever is already in server/data. A later start leaves
 * the store as it is and does not replace it with an empty database.
 */
export function resolveDataDir() {
  if (process.env.ATTEST_DATA_DIR) return path.resolve(process.env.ATTEST_DATA_DIR);
  if (!fs.existsSync(USER_STORE)) return BUNDLED_DATA_DIR;
  const durable = path.join(USER_STORE, "attest-data");
  fs.mkdirSync(durable, { recursive: true });
  if (!fs.existsSync(path.join(durable, "attest.sqlite"))) {
    for (const name of KEPT) copyMissing(path.join(BUNDLED_DATA_DIR, name), path.join(durable, name));
  }
  return durable;
}
