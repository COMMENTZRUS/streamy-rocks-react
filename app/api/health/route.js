import { NextResponse } from "next/server";
import { getRuntimeConfig, getRuntimeWarnings } from "../../../lib/config/env";

export async function GET() {
  const config = getRuntimeConfig();
  const warnings = getRuntimeWarnings();
  return NextResponse.json({
    ok: true,
    mode: warnings.length === 0 ? "production-ready" : "needs-config",
    config,
    warnings,
    timestamp: new Date().toISOString(),
  });
}
