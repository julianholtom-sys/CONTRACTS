// Run on the PC, with the app stopped, from the repo root.
// Moves the mailbox password out of the database into server/data/smtp-pass.txt
// (gitignored), then checkpoints the database so it can be committed.
// Refuses a database that has no Word contracts, so an empty copy is never published.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dbPath = path.join(root, "server", "data", "attest.sqlite");
const passFile = path.join(root, "server", "data", "smtp-pass.txt");

if (!fs.existsSync(dbPath)) {
  console.error(`No database at ${dbPath}`);
  process.exit(1);
}

const db = new DatabaseSync(dbPath);
const contracts = db
  .prepare(
    "SELECT COUNT(*) AS n FROM templates WHERE docx_ref IS NOT NULL AND trim(docx_ref) != ''"
  )
  .get();
if (!contracts.n) {
  console.error("This database has no Word contracts. Refusing to publish it.");
  process.exit(1);
}

let moved = false;
for (const table of ["compliance_company", "entities"]) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all().map((column) => column.name);
  if (!cols.includes("smtp_pass")) continue;
  const rows = db
    .prepare(
      `SELECT smtp_pass FROM ${table} WHERE smtp_pass IS NOT NULL AND trim(smtp_pass) != ''`
    )
    .all();
  if (rows.length && !moved) {
    fs.writeFileSync(passFile, String(rows[0].smtp_pass).trim() + "\n", { mode: 0o600 });
    moved = true;
  }
  db.prepare(`UPDATE ${table} SET smtp_pass = NULL WHERE smtp_pass IS NOT NULL`).run();
}
db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
db.close();
console.log(moved ? "Mailbox password moved to server/data/smtp-pass.txt" : "No mailbox password was stored in the database");
console.log("Database is ready to commit. Leave initial-admin.txt and smtp-pass.txt out of git.");
