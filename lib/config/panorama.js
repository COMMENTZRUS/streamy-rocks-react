let warnedLegacyEnv = false;

/**
 * Canonical Panorama API base URL resolver.
 * Uses `PANORAMA_API_BASE_URL` as canonical with fallback warning for `PANORAMA_MARKET_API_URL`
 * during rollout so all Streamy web routes stay unified on one env var.
 */
export function getPanoramaApiBaseUrl() {
  const canonical = String(process.env.PANORAMA_API_BASE_URL || "").trim();
  if (canonical) {
    return canonical.replace(/\/+$/, "");
  }
  const fallback = String(process.env.PANORAMA_MARKET_API_URL || "").trim();
  if (fallback) {
    if (!warnedLegacyEnv) {
      warnedLegacyEnv = true;
      console.warn(
        "[streamy] DEPRECATION: PANORAMA_MARKET_API_URL is deprecated in streamy-rocks-react; migrate to canonical PANORAMA_API_BASE_URL."
      );
    }
    return fallback.replace(/\/+$/, "");
  }
  return "";
}

export const getPanoramaMarketApiUrl = getPanoramaApiBaseUrl;

export function getPanoramaPublisherId(explicitPublisherId = "") {
  return (
    String(explicitPublisherId || process.env.PANORAMA_PUBLISHER_ID || "").trim() ||
    "pub_streamy"
  );
}

export function getPanoramaServiceToken() {
  return String(process.env.PANORAMA_SERVICE_TOKEN || "").trim();
}

export function getPanoramaIngestionSecret() {
  return String(
    process.env.PANORAMA_PUBLISHER_SECRET ||
      process.env.PANORAMA_INGESTION_SECRET ||
      process.env.INGESTION_SIGNING_SECRET ||
      process.env.PANORAMA_API_KEY ||
      ""
  ).trim();
}
