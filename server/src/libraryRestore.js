import fs from "node:fs";
import path from "node:path";
import { db } from "./db.js";
import { mergeRows } from "./fileSync.js";
import { importLibrary, readLibraryRows } from "./fileLibrary.js";
import { findLibraryDir } from "./libraryPath.js";
import { saveStoredRef } from "./storage.js";

const DOCUMENT_TABLES = ["templates", "pack_templates", "appendices", "document_covers", "entity_assets"];
const TEMPLATE_CHILDREN = ["template_roles", "template_fields", "template_versions"];

let restored = false;

function storageRef(value) {
  return String(value || "")
    .replace(/^local:\/\//, "")
    .replace(/\\/g, "/")
    .replace(/^\/+/, "");
}

function ensureStored(value) {
  try {
    const ref = storageRef(value);
    if (!ref || ref.includes("..")) return "";
    const present = db.prepare("SELECT 1 AS present FROM stored_files WHERE storage_ref = ?").get(ref);
    if (present) return ref;
    const root = path.join(findLibraryDir(), "files");
    const full = path.resolve(root, ...ref.split("/"));
    if (!full.startsWith(root) || !fs.existsSync(full)) return "";
    saveStoredRef(ref, fs.readFileSync(full));
    return ref;
  } catch {
    return "";
  }
}

function moveEntity(fromId, toId) {
  const tables = db
    .prepare(
      `SELECT table_name AS name
       FROM information_schema.columns
       WHERE table_schema = 'public' AND column_name = 'entity_id'`
    )
    .all();
  for (const { name } of tables) {
    if (!/^[a-z][a-z0-9_]*$/.test(name) || name === "entities") continue;
    try {
      db.prepare(`UPDATE "${name}" SET entity_id = ? WHERE entity_id = ?`).run(toId, fromId);
    } catch {
      if (name === "user_entity_access") {
        db.prepare(`DELETE FROM "${name}" WHERE entity_id = ?`).run(fromId);
      }
    }
  }
  db.prepare("UPDATE entities SET is_active = 0 WHERE id = ?").run(fromId);
}

const RETIRED_DEMO_SLUGS = new Set(["acme", "northwind", "contoso", "fabrikam", "adventureworks"]);

/** One broker per slug, using the id the saved contracts were filed under when that row exists. */
function brokerIds() {
  const map = new Map();
  for (const saved of readLibraryRows("entities")) {
    if (!saved?.id || !saved.slug) continue;
    if (RETIRED_DEMO_SLUGS.has(saved.slug)) {
      db.prepare("UPDATE entities SET is_active = 0 WHERE slug = ?").run(saved.slug);
      continue;
    }
    const twins = db.prepare("SELECT id FROM entities WHERE slug = ?").all(saved.slug);
    if (!twins.length) continue;
    const canonical = twins.find((row) => row.id === saved.id) || twins[0];
    for (const twin of twins) {
      if (twin.id !== canonical.id) moveEntity(twin.id, canonical.id);
    }
    map.set(saved.id, canonical.id);
  }
  return map;
}

function withBroker(rows, ids) {
  return rows.map((row) => {
    if (!row || !row.entity_id || !ids.has(row.entity_id)) return row;
    return { ...row, entity_id: ids.get(row.entity_id) };
  });
}

function preferSavedContract(entityId, contractType) {
  const rows = db
    .prepare(
      `SELECT id, docx_ref FROM templates
       WHERE entity_id = ? AND contract_type = ? AND is_active = 1 AND is_master = 1`
    )
    .all(entityId, contractType);
  const saved = rows.find((row) => row.docx_ref);
  if (!saved) return;
  for (const row of rows) {
    if (row.id !== saved.id) {
      db.prepare("UPDATE templates SET is_active = 0, is_master = 0 WHERE id = ?").run(row.id);
    }
  }
}

function preferSavedPack(entityId, contractType) {
  const rows = db
    .prepare(
      `SELECT id, docx_ref FROM pack_templates
       WHERE entity_id = ? AND contract_type = ? AND is_active = 1
       ORDER BY created_at DESC`
    )
    .all(entityId, contractType);
  const saved = rows.find((row) => ensureStored(row.docx_ref));
  if (!saved || rows.length < 2) return;
  for (const row of rows) {
    if (row.id !== saved.id) db.prepare("UPDATE pack_templates SET is_active = 0 WHERE id = ?").run(row.id);
  }
}

function preferSavedAssets(ids) {
  const rows = readLibraryRows("entity_assets").filter((row) => row?.is_active && row.entity_id && row.id);
  const best = new Map();
  for (const row of rows) {
    const entityId = ids.get(row.entity_id) || row.entity_id;
    if (!db.prepare("SELECT id FROM entities WHERE id = ? AND is_active = 1").get(entityId)) continue;
    const key = `${entityId}:${row.kind}`;
    const prev = best.get(key);
    if (!prev || String(row.created_at || "") > String(prev.row.created_at || "")) best.set(key, { entityId, row });
  }
  for (const { entityId, row } of best.values()) {
    const ref = ensureStored(row.storage_ref);
    const saved = db.prepare("SELECT id, entity_id FROM entity_assets WHERE id = ?").get(row.id);
    if (saved && saved.entity_id !== entityId) {
      db.prepare("UPDATE entity_assets SET entity_id = ? WHERE id = ?").run(entityId, row.id);
    }
    if (!ref || !saved) continue;
    db.prepare("UPDATE entity_assets SET is_active = 0 WHERE entity_id = ? AND kind = ? AND id != ?").run(entityId, row.kind, row.id);
    db.prepare("UPDATE entity_assets SET is_active = 1, storage_ref = ?, name = ? WHERE id = ?").run(ref, row.name || "", row.id);
    if (row.kind !== "logo") continue;
    const entity = db.prepare("SELECT brand_json FROM entities WHERE id = ?").get(entityId);
    const brand = JSON.parse(entity?.brand_json || "{}");
    brand.logo_asset_id = row.id;
    db.prepare("UPDATE entities SET brand_json = ? WHERE id = ?").run(JSON.stringify(brand), entityId);
  }
}

function restorePartyFiles(ids) {
  const parties = withBroker(readLibraryRows("directory_parties"), ids);
  const fileTarget = new Map();
  for (const row of parties) {
    if (!row?.id || !row.entity_id) continue;
    if (!db.prepare("SELECT id FROM entities WHERE id = ?").get(row.entity_id)) continue;
    let targetId = row.id;
    if ((row.kind === "contractor" || row.kind === "supplier") && row.company_number) {
      const existing = db
        .prepare(
          "SELECT id FROM directory_parties WHERE kind = ? AND entity_id = ? AND company_number = ? AND id != ?"
        )
        .get(row.kind, row.entity_id, row.company_number, row.id);
      if (existing) targetId = existing.id;
    }
    if (row.kind === "broker") {
      const existing = db
        .prepare(
          "SELECT id FROM directory_parties WHERE kind = 'broker' AND entity_id = ? AND id != ? ORDER BY created_at LIMIT 1"
        )
        .get(row.entity_id, row.id);
      if (existing) targetId = existing.id;
    }
    if (targetId !== row.id) fileTarget.set(row.id, targetId);
    if (row.signature_ref) ensureStored(row.signature_ref);
    if (targetId !== row.id && row.signature_ref) {
      db.prepare(
        `UPDATE directory_parties
         SET signature_ref = CASE WHEN signature_ref IS NULL OR trim(signature_ref) = '' THEN ? ELSE signature_ref END,
             signature_method = CASE WHEN signature_method IS NULL OR trim(signature_method) = '' THEN ? ELSE signature_method END
         WHERE id = ?`
      ).run(row.signature_ref, row.signature_method || "", targetId);
    }
  }
  try {
    mergeRows(
      "directory_parties",
      parties.filter((row) => row?.id && !fileTarget.has(row.id))
    );
  } catch {
    // Parties this copy cannot store stay out of the list.
  }
  const files = readLibraryRows("party_files").map((file) => {
    if (!file) return file;
    if (file.storage_ref) ensureStored(file.storage_ref);
    const target = fileTarget.get(file.party_id);
    return target ? { ...file, party_id: target } : file;
  });
  try {
    mergeRows("party_files", files);
  } catch {
    // A document whose company record is missing is left in the library.
  }
  for (const file of files) {
    if (!file?.id || !file.party_id) continue;
    const saved = db.prepare("SELECT party_id FROM party_files WHERE id = ?").get(file.id);
    if (!saved || saved.party_id === file.party_id) continue;
    try {
      db.prepare("UPDATE party_files SET party_id = ? WHERE id = ?").run(file.party_id, file.id);
    } catch {
      // The document stays on the record that already holds it.
    }
  }
}

/**
 * Put the contracts, packs and other files saved in server/library onto the brokers
 * this database actually has. A broker created with a new id still receives the files
 * saved against that broker's name.
 */
export function restoreSavedLibrary() {
  if (restored) return { restored: true };
  if (!fs.existsSync(path.join(findLibraryDir(), "records.json"))) return { restored: false };
  try {
  importLibrary({ files: false });
  const ids = brokerIds();
  for (const table of DOCUMENT_TABLES) {
    try {
      mergeRows(table, withBroker(readLibraryRows(table), ids));
    } catch {
      // A table this copy does not have is left in the library.
    }
  }
  for (const table of TEMPLATE_CHILDREN) {
    try {
      mergeRows(table, readLibraryRows(table));
    } catch {
      // Signature fields are filled when the template row exists.
    }
  }
  for (const row of readLibraryRows("templates")) {
    if (!row?.id) continue;
    const docx = ensureStored(row.docx_ref);
    const source = ensureStored(row.source_url);
    const entityId = ids.get(row.entity_id) || row.entity_id;
    if (entityId && row.contract_type && docx) {
      const onBroker = db
        .prepare(
          `SELECT id FROM templates
           WHERE entity_id = ? AND contract_type = ? AND is_active = 1 AND is_master = 1
             AND docx_ref IS NOT NULL AND trim(docx_ref) != ''
           LIMIT 1`
        )
        .get(entityId, row.contract_type);
      const saved = db.prepare("SELECT id, entity_id FROM templates WHERE id = ?").get(row.id);
      if (!onBroker && saved && saved.entity_id !== entityId) {
        db.prepare("UPDATE templates SET entity_id = ?, is_active = 1, is_master = 1 WHERE id = ?").run(entityId, row.id);
      }
    }
    const current = db.prepare("SELECT source_url, docx_ref FROM templates WHERE id = ?").get(row.id);
    if (current && docx && !String(current.docx_ref || "").trim()) {
      db.prepare("UPDATE templates SET docx_ref = ? WHERE id = ?").run(docx, row.id);
    }
    if (current && source && (!String(current.source_url || "").trim() || String(current.source_url).includes("\\"))) {
      db.prepare("UPDATE templates SET source_url = ? WHERE id = ?").run(`local://${source}`, row.id);
    }
    if (entityId && row.contract_type) preferSavedContract(entityId, row.contract_type);
  }
  for (const row of readLibraryRows("pack_templates")) {
    if (!row?.id) continue;
    ensureStored(row.docx_ref);
    ensureStored(row.preview_ref);
    const entityId = ids.get(row.entity_id) || row.entity_id;
    if (entityId && row.contract_type && row.docx_ref) {
      const onBroker = db
        .prepare(
          `SELECT id FROM pack_templates
           WHERE entity_id = ? AND contract_type = ? AND is_active = 1
             AND docx_ref IS NOT NULL AND trim(docx_ref) != ''
           LIMIT 1`
        )
        .get(entityId, row.contract_type);
      const saved = db.prepare("SELECT id, entity_id FROM pack_templates WHERE id = ?").get(row.id);
      if (!onBroker && saved && saved.entity_id !== entityId) {
        db.prepare("UPDATE pack_templates SET entity_id = ?, is_active = 1 WHERE id = ?").run(entityId, row.id);
      }
    }
    if (entityId && row.contract_type) preferSavedPack(entityId, row.contract_type);
  }
  preferSavedAssets(ids);
  restorePartyFiles(ids);
  restored = true;
  return { restored: true };
  } catch (err) {
    console.error("Library restore failed:", err.message);
    restored = true;
    return { restored: false };
  }
}
