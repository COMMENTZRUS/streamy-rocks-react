#!/usr/bin/env node
import { runMigrations } from "../lib/db/client.js";

async function main() {
  const usingDirect = Boolean(String(process.env.DIRECT_DATABASE_URL || "").trim());
  const hasUrl = usingDirect || Boolean(String(process.env.DATABASE_URL || "").trim());
  if (!hasUrl) {
    console.error("[db:migrate] Missing DIRECT_DATABASE_URL or DATABASE_URL environment variable.");
    process.exit(1);
  }
  console.log(
    `[db:migrate] Applying idempotent Streamy schema migrations via ${usingDirect ? "DIRECT_DATABASE_URL" : "DATABASE_URL"}...`,
  );
  await runMigrations();
  console.log("[db:migrate] Schema migrations applied successfully.");
}

main().catch((err) => {
  console.error("[db:migrate] Migration failed:", err?.message || err);
  process.exit(1);
});
