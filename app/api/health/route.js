import { NextResponse } from "next/server";
import { getSession } from "../../../lib/auth/session";
import { isStreamyAdmin } from "../../../lib/auth/admin";
import { verifyServiceJwt } from "../../../lib/auth/serviceJwt";
import { getRuntimeConfig, getRuntimeWarnings } from "../../../lib/config/env";

async function isAuthorizedForDiagnostics(req) {
  const authHeader = String(req?.headers?.get("authorization") || "");
  if (authHeader.startsWith("Bearer ")) {
    const token = authHeader.slice(7).trim();
    if (verifyServiceJwt(token, { requiredScopes: ["internal:read"] })) {
      return true;
    }
  }
  try {
    const session = await getSession();
    if (session?.privyUserId && isStreamyAdmin(session.privyUserId)) {
      return true;
    }
  } catch {
    // Unauthenticated or misconfigured session secret: fall back to minimal public response.
  }
  return false;
}

export async function GET(req) {
  const authorized = await isAuthorizedForDiagnostics(req);
  if (!authorized) {
    return NextResponse.json({
      ok: true,
      timestamp: new Date().toISOString(),
    });
  }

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
