import { Pool } from "pg";
import { schemaSql } from "./schema.js";

export const DEFAULT_PG_POOL_MAX = 3;
export const MAX_SERVERLESS_PG_POOL_MAX = 3;
export const DEFAULT_PG_IDLE_TIMEOUT_MS = 10_000;
export const DEFAULT_PG_CONNECT_TIMEOUT_MS = 5_000;

let pool = null;
let warnedDirectNeonUrl = false;

export function hasDatabase() {
  return Boolean(String(process.env.DATABASE_URL || "").trim());
}

function parsePositiveInt(raw, fallback) {
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 1) return fallback;
  return Math.floor(n);
}

/**
 * Returns true if the Postgres connection string points to a Neon host without `-pooler`.
 * Direct Neon endpoints exhaust connection limits quickly under Vercel serverless fan-out.
 */
export function isDirectNeonUrl(connectionString) {
  const raw = String(connectionString || "").trim();
  if (!raw) return false;
  try {
    const parsed = new URL(raw);
    const host = parsed.hostname.toLowerCase();
    return host.endsWith(".neon.tech") && !host.includes("-pooler");
  } catch {
    return false;
  }
}

/**
 * Builds Vercel-serverless-safe `pg.Pool` configuration.
 * Clamps `max` to 1..3 (default 3) so concurrent lambda cold starts don't exhaust Postgres.
 */
export function buildPoolConfig(env = process.env) {
  const connectionString = String(env.DATABASE_URL || "").trim();
  const requestedMax = parsePositiveInt(env.PG_POOL_MAX, DEFAULT_PG_POOL_MAX);
  const max = Math.min(MAX_SERVERLESS_PG_POOL_MAX, Math.max(1, requestedMax));
  const idleTimeoutMillis = parsePositiveInt(env.PG_IDLE_TIMEOUT_MS, DEFAULT_PG_IDLE_TIMEOUT_MS);
  const connectionTimeoutMillis = parsePositiveInt(
    env.PG_CONNECT_TIMEOUT_MS,
    DEFAULT_PG_CONNECT_TIMEOUT_MS,
  );

  return {
    connectionString,
    max,
    idleTimeoutMillis,
    connectionTimeoutMillis,
    allowExitOnIdle: true,
  };
}

function warnIfDirectNeonInProd(connectionString) {
  if (
    !warnedDirectNeonUrl &&
    process.env.NODE_ENV === "production" &&
    isDirectNeonUrl(connectionString)
  ) {
    warnedDirectNeonUrl = true;
    console.warn(
      "[streamy-db] DATABASE_URL appears to use a direct Neon endpoint without '-pooler'. " +
        "Use Neon's pooled '-pooler' hostname for DATABASE_URL in production and reserve the direct URL for DIRECT_DATABASE_URL (npm run db:migrate).",
    );
  }
}

export function getPool() {
  if (!pool) {
    const config = buildPoolConfig(process.env);
    warnIfDirectNeonInProd(config.connectionString);
    pool = new Pool(config);
  }
  return pool;
}

export async function closePool() {
  if (pool) {
    const current = pool;
    pool = null;
    await current.end().catch(() => {});
  }
}

/**
 * Explicit schema migration runner for CI/deploy scripts (`scripts/migrate.mjs`) and tests ONLY.
 * Never invoked from hot request paths (`sql()` / `withTransaction()`).
 */
export async function runMigrations({ connectionString } = {}) {
  const targetUrl = String(
    connectionString || process.env.DIRECT_DATABASE_URL || process.env.DATABASE_URL || "",
  ).trim();
  if (!targetUrl) {
    throw new Error("DIRECT_DATABASE_URL or DATABASE_URL is required to run migrations");
  }
  const migrationPool = new Pool({
    connectionString: targetUrl,
    max: 1,
    idleTimeoutMillis: DEFAULT_PG_IDLE_TIMEOUT_MS,
    connectionTimeoutMillis: DEFAULT_PG_CONNECT_TIMEOUT_MS,
    allowExitOnIdle: true,
  });
  try {
    await migrationPool.query(schemaSql);
    return { ok: true };
  } finally {
    await migrationPool.end().catch(() => {});
  }
}

/**
 * Hot-path SQL query helper. Never runs DDL (`CREATE TABLE` / `ALTER TABLE`) on cold starts.
 */
export async function sql(query, params = []) {
  if (!hasDatabase()) {
    throw new Error("DATABASE_URL is not configured");
  }
  const p = getPool();
  return p.query(query, params);
}

/**
 * Hot-path transaction helper. Never runs DDL (`CREATE TABLE` / `ALTER TABLE`) on cold starts.
 */
export async function withTransaction(fn) {
  if (!hasDatabase()) {
    throw new Error("DATABASE_URL is not configured");
  }
  const p = getPool();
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
