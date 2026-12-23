import { PrivyClient } from "@privy-io/server-auth";

/** @type {PrivyClient | null} */
let cachedClient = null;
let cachedSignature = "";

export function isPrivyConfigured() {
  return Boolean(String(process.env.NEXT_PUBLIC_PRIVY_APP_ID || "").trim());
}

/**
 * Privy server verification is mandatory in production, whenever NEXT_PUBLIC_PRIVY_APP_ID
 * is configured, or whenever REQUIRE_PRIVY_SERVER_VERIFICATION is explicitly enabled.
 */
export function isStrictPrivyRequired() {
  return (
    process.env.NODE_ENV === "production" ||
    isPrivyConfigured() ||
    process.env.REQUIRE_PRIVY_SERVER_VERIFICATION === "true"
  );
}

/**
 * Demo login is strictly limited to non-production environments with explicit opt-in.
 */
export function isDemoLoginEnabled() {
  return process.env.NODE_ENV !== "production" && process.env.ENABLE_DEMO_LOGIN === "true";
}

export function getPrivyClient() {
  const appId = String(process.env.NEXT_PUBLIC_PRIVY_APP_ID || "").trim();
  const appSecret = String(process.env.PRIVY_APP_SECRET || "").trim();
  if (!appId || !appSecret) return null;
  const sig = `${appId}:${appSecret}`;
  if (!cachedClient || cachedSignature !== sig) {
    cachedClient = new PrivyClient(appId, appSecret);
    cachedSignature = sig;
  }
  return cachedClient;
}

export function resetPrivyClientCache() {
  cachedClient = null;
  cachedSignature = "";
}

export async function verifyPrivyAccessToken(token) {
  if (!token || typeof token !== "string") return null;
  const client = getPrivyClient();
  if (!client) return null;
  try {
    const claims = await client.verifyAuthToken(token);
    return claims;
  } catch {
    return null;
  }
}

export function getPrivyConfigSummary() {
  return {
    appIdConfigured: isPrivyConfigured(),
    secretConfigured: Boolean(String(process.env.PRIVY_APP_SECRET || "").trim()),
    strictVerificationRequired: isStrictPrivyRequired(),
    note: "In production (or whenever NEXT_PUBLIC_PRIVY_APP_ID is set), PRIVY_APP_SECRET is required for fail-closed token verification.",
  };
}
