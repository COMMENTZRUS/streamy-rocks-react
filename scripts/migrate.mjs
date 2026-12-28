#!/usr/bin/env node
import { runMigrations } from "../lib/db/client.js";

async function main() {
  const optional = process.argv.includes("--optional");
  const usingDirect = Boolean(String(process.env.DIRECT_DATABASE_URL || "").trim());
  const hasUrl = usingDirect || Boolean(String(process.env.DATABASE_URL || "").trim());
  if (!hasUrl) {
    if (optional) {
      console.log("[db:migrate] Skipping optional migration (no DATABASE_URL configured).");
      return;
    }
    console.error("[db:migrate] Missing DIRECT_DATABASE_URL or DATABASE_URL environment variable.");
    process.exit(1);
  }
  console.log(
    `[db:migrate] Applying idempotent Streamy schema migrations via ${usingDirect ? "DIRECT_DATABASE_URL" : "DATABASE_URL"}...`,
  );
  await runMigrations();
  console.log("[db:migrate] Schema migrations applied successfully.");
  process.exit(0);
}

main().catch((err) => {
  console.error("[db:migrate] Migration failed:", err?.message || err);
  process.exit(1);
});
