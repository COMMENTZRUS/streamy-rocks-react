import { Pool } from "pg";
import { schemaSql } from "./schema.js";

let pool;
let schemaReady = false;

export function hasDatabase() {
  return Boolean(process.env.DATABASE_URL);
}

function getPool() {
  if (!pool) {
    pool = new Pool({ connectionString: process.env.DATABASE_URL });
  }
  return pool;
}

async function ensureSchema(p) {
  if (!schemaReady) {
    await p.query(schemaSql);
    schemaReady = true;
  }
}

export async function sql(query, params = []) {
  if (!hasDatabase()) {
    throw new Error("DATABASE_URL is not configured");
  }
  const p = getPool();
  await ensureSchema(p);
  return p.query(query, params);
}

export async function withTransaction(fn) {
  if (!hasDatabase()) {
    throw new Error("DATABASE_URL is not configured");
  }
  const p = getPool();
  await ensureSchema(p);
  const client = await p.connect();
  try {
    await client.query("BEGIN");
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}
