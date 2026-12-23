import { getPanoramaApiBaseUrl } from "./panorama";
import { isUpstashRateLimitConfigured } from "../rateLimit";

export function getRuntimeConfig() {
  return {
    hasPrivyAppId: Boolean(process.env.NEXT_PUBLIC_PRIVY_APP_ID),
    hasPrivySecret: Boolean(process.env.PRIVY_APP_SECRET),
    hasSessionSecret: Boolean(process.env.SESSION_SECRET),
    hasDatabaseUrl: Boolean(process.env.DATABASE_URL),
    hasBlobToken: Boolean(process.env.BLOB_READ_WRITE_TOKEN),
    hasUpstashRedis: isUpstashRateLimitConfigured(),
    hasPanorama: Boolean(getPanoramaApiBaseUrl()),
    usingDeprecatedPanoramaEnv: Boolean(
      !process.env.PANORAMA_API_BASE_URL && process.env.PANORAMA_MARKET_API_URL,
    ),
    hasAdminAllowlist: Boolean((process.env.STREAMY_ADMIN_PRIVY_USER_IDS || "").trim()),
    strictPrivyVerification: process.env.REQUIRE_PRIVY_SERVER_VERIFICATION === "true",
    nodeEnv: process.env.NODE_ENV || "development",
  };
}

export function getRuntimeWarnings() {
  const c = getRuntimeConfig();
  const warnings = [];
  const isProd = c.nodeEnv === "production";

  if (!c.hasPrivyAppId) warnings.push("NEXT_PUBLIC_PRIVY_APP_ID missing.");
  if (!c.hasPrivySecret) warnings.push("PRIVY_APP_SECRET missing; server-side token verification is disabled.");
  if (isProd && !c.hasSessionSecret) warnings.push("SESSION_SECRET missing; required in production.");
  if (isProd && !c.hasDatabaseUrl) warnings.push("DATABASE_URL missing; required in production.");
  if (!c.hasDatabaseUrl) warnings.push("DATABASE_URL missing; running in in-memory mode.");
  if (!c.hasBlobToken) warnings.push("BLOB_READ_WRITE_TOKEN missing; uploads use mock fallback.");
  if (!c.hasPanorama) warnings.push("PANORAMA_API_BASE_URL missing; ads run in mock/fallback mode.");
  if (c.usingDeprecatedPanoramaEnv) {
    warnings.push("PANORAMA_MARKET_API_URL is deprecated; migrate to canonical PANORAMA_API_BASE_URL.");
  }
  if (!c.hasAdminAllowlist) warnings.push("STREAMY_ADMIN_PRIVY_USER_IDS missing; /admin is locked.");
  if (isProd && c.strictPrivyVerification && !c.hasPrivySecret) {
    warnings.push("REQUIRE_PRIVY_SERVER_VERIFICATION=true but PRIVY_APP_SECRET is missing.");
  }
  return warnings;
}
