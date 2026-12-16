import pg from "pg";
import { databaseUrl } from "./databaseUrl.js";

const cache = globalThis;

function pool() {
  cache.dbPool ??= new pg.Pool({ connectionString: databaseUrl(), max: 5 });
  return cache.dbPool;
}

export async function querySql(text, params = []) {
  const result = await pool().query(text, params);
  return { rows: result.rows, changes: result.rowCount || 0 };
}

export async function sql(text, params = []) {
  return (await querySql(text, params)).rows;
}

export async function execSql(text) {
  await pool().query(text);
}
