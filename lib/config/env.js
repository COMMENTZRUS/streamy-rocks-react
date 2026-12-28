import {
  getPanoramaApiBaseUrl,
  getPanoramaIngestionSecret,
  getPanoramaServiceToken,
} from "./panorama";
import { isStrictPrivyRequired } from "../auth/privy";
import { getServiceJwtSecret } from "../auth/serviceJwt";
import { isUpstashRateLimitConfigured } from "../rateLimit";
import { isDirectNeonUrl } from "../db/client";
import { resolveVideoUploadProvider } from "../video/upload";

export function getRuntimeConfig() {
  const sessionSecret = String(process.env.SESSION_SECRET || "");
  const videoProvider = resolveVideoUploadProvider();
  return {
    hasPrivyAppId: Boolean(process.env.NEXT_PUBLIC_PRIVY_APP_ID),
    hasPrivySecret: Boolean(process.env.PRIVY_APP_SECRET),
    hasSessionSecret: Buffer.byteLength(sessionSecret, "utf8") >= 32,
    hasDatabaseUrl: Boolean(process.env.DATABASE_URL),
    isDirectNeonDatabaseUrl: isDirectNeonUrl(process.env.DATABASE_URL),
    videoProvider,
    hasBlobToken: Boolean(process.env.BLOB_READ_WRITE_TOKEN),
    hasUpstashRedis: isUpstashRateLimitConfigured(),
    hasPanorama: Boolean(getPanoramaApiBaseUrl()),
    hasPanoramaServiceToken: Boolean(getPanoramaServiceToken()),
    hasPanoramaPublisherSecret: Boolean(getPanoramaIngestionSecret()),
    hasServiceJwtSecret: Boolean(getServiceJwtSecret()),
    hasPayoutsApiUrl: Boolean(String(process.env.STREAMY_PAYOUTS_API_URL || "").trim()),
    hasGraphApiUrl: Boolean(String(process.env.STREAMY_GRAPH_API_URL || "").trim()),
    usingDeprecatedPanoramaEnv: Boolean(
      !process.env.PANORAMA_API_BASE_URL && process.env.PANORAMA_MARKET_API_URL,
    ),
    hasAdminAllowlist: Boolean((process.env.STREAMY_ADMIN_PRIVY_USER_IDS || "").trim()),
    strictPrivyVerification: isStrictPrivyRequired(),
    nodeEnv: process.env.NODE_ENV || "development",
  };
}

export function getRuntimeWarnings() {
  const c = getRuntimeConfig();
  const warnings = [];
  const isProd = c.nodeEnv === "production";

  if (!c.hasPrivyAppId) warnings.push("NEXT_PUBLIC_PRIVY_APP_ID missing.");
  if (!c.hasPrivySecret) warnings.push("PRIVY_APP_SECRET missing; server-side token verification will fail closed.");
  if (isProd && !c.hasSessionSecret) warnings.push("SESSION_SECRET missing or < 32 bytes; required in production.");
  if (isProd && !c.hasDatabaseUrl) warnings.push("DATABASE_URL missing; required in production.");
  if (isProd && c.isDirectNeonDatabaseUrl) {
    warnings.push("DATABASE_URL uses a direct Neon host without '-pooler'; use the pooled URL for serverless traffic.");
  }
  if (!c.hasDatabaseUrl) warnings.push("DATABASE_URL missing; running in in-memory mode.");
  if (c.videoProvider === "mock") {
    warnings.push("No video storage provider configured (Bunny Stream / Cloudflare Stream or R2); uploads use mock fallback.");
  } else if (c.videoProvider === "vercel-blob") {
    warnings.push("Using legacy Vercel Blob fallback for video delivery; migrate to Bunny Stream or Cloudflare Stream/R2.");
  }
  if (!c.hasPanorama) warnings.push("PANORAMA_API_BASE_URL missing; ads run in mock/fallback mode.");
  if (c.hasPanorama && !c.hasPanoramaPublisherSecret) {
    warnings.push("PANORAMA_PUBLISHER_SECRET missing; signed Panorama ad ingest is disabled.");
  }
  if (c.usingDeprecatedPanoramaEnv) {
    warnings.push("PANORAMA_MARKET_API_URL is deprecated; migrate to canonical PANORAMA_API_BASE_URL.");
  }
  if ((c.hasPayoutsApiUrl || c.hasGraphApiUrl) && !c.hasServiceJwtSecret) {
    warnings.push("STREAMY_SERVICE_JWT_SECRET missing; outbound streamy-os calls cannot use Bearer JWT auth.");
  }
  if (!c.hasAdminAllowlist) warnings.push("STREAMY_ADMIN_PRIVY_USER_IDS missing; /admin is locked.");
  if (isProd && c.strictPrivyVerification && !c.hasPrivySecret) {
    warnings.push("Strict Privy verification is active in production but PRIVY_APP_SECRET is missing.");
  }
  return warnings;
}
