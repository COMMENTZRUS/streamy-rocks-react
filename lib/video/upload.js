import crypto from "node:crypto";
import { isSafeMediaUrl } from "../security/url.js";

export const ALLOWED_VIDEO_EXTENSIONS_RE = /\.(mp4|webm|mov|mkv)$/i;

export const ALLOWED_VIDEO_CONTENT_TYPES = [
  "video/mp4",
  "video/webm",
  "video/quicktime",
  "video/x-matroska",
];

export const BUNNY_TUS_UPLOAD_ENDPOINT = "https://video.bunnycdn.com/tusupload";

export function getMaxUploadBytes() {
  const mb = Number(process.env.STREAMY_MAX_UPLOAD_MB || 500);
  if (!Number.isFinite(mb) || mb < 1) return 500 * 1024 * 1024;
  return Math.min(2048, mb) * 1024 * 1024;
}

export function buildBlobClientTokenOptions({ token, storageKey, ttlMs = 15 * 60 * 1000 }) {
  return {
    token,
    pathname: storageKey,
    validUntil: Date.now() + ttlMs,
    maximumSizeInBytes: getMaxUploadBytes(),
    allowedContentTypes: ALLOWED_VIDEO_CONTENT_TYPES,
    allowOverwrite: false,
  };
}

export function buildBunnyHlsUrl(videoGuid, cdnHostname) {
  const guid = String(videoGuid || "").trim();
  const host = String(cdnHostname || "")
    .trim()
    .replace(/^https?:\/\//i, "")
    .replace(/\/+$/, "");
  if (!guid || !host) return "";
  const url = `https://${host}/${encodeURIComponent(guid)}/playlist.m3u8`;
  return isSafeMediaUrl(url) ? url : "";
}

export function buildCloudflareStreamHlsUrl(videoUid, customerSubdomain) {
  const uid = String(videoUid || "").trim();
  const rawSub = String(customerSubdomain || "")
    .trim()
    .replace(/^https?:\/\//i, "")
    .replace(/\/+$/, "");
  if (!uid || !rawSub) return "";
  const host = rawSub.includes(".") ? rawSub : `${rawSub}.cloudflarestream.com`;
  const url = `https://${host}/${encodeURIComponent(uid)}/manifest/video.m3u8`;
  return isSafeMediaUrl(url) ? url : "";
}

export function buildR2PublicUrl(storageKey, publicBaseUrl) {
  const key = String(storageKey || "")
    .trim()
    .replace(/^r2\//i, "")
    .replace(/^\/+/, "");
  const base = String(publicBaseUrl || "")
    .trim()
    .replace(/\/+$/, "");
  if (!key || !base) return "";
  const url = `${base}/${key}`;
  return isSafeMediaUrl(url) ? url : "";
}

/**
 * Resolves the primary video upload/egress provider in priority order:
 * 1. Bunny Stream (HLS ABR)
 * 2. Cloudflare Stream (HLS ABR)
 * 3. Cloudflare R2 (public CDN egress)
 * 4. Vercel Blob (explicit legacy fallback ONLY when Bunny & Cloudflare are unconfigured)
 * 5. Mock (unconfigured dev)
 */
export function resolveVideoUploadProvider(env = process.env) {
  const bunnyLibraryId = String(env.BUNNY_STREAM_LIBRARY_ID || "").trim();
  const bunnyApiKey = String(env.BUNNY_STREAM_API_KEY || "").trim();
  if (bunnyLibraryId && bunnyApiKey) {
    return "bunny-stream";
  }

  const cfAccountId = String(env.CLOUDFLARE_ACCOUNT_ID || "").trim();
  const cfStreamToken = String(env.CLOUDFLARE_STREAM_API_TOKEN || "").trim();
  if (cfAccountId && cfStreamToken) {
    return "cloudflare-stream";
  }

  const r2UploadUrl = String(env.CLOUDFLARE_R2_UPLOAD_ENDPOINT || "").trim();
  const r2PublicBase = String(
    env.CLOUDFLARE_R2_PUBLIC_BASE_URL || env.NEXT_PUBLIC_VIDEO_CDN_BASE_URL || "",
  ).trim();
  if (r2UploadUrl && r2PublicBase) {
    return "cloudflare-r2";
  }

  if (String(env.BLOB_READ_WRITE_TOKEN || "").trim()) {
    return "vercel-blob";
  }

  return "mock";
}

/**
 * Computes a short-lived Bunny Stream Tus upload signature (never exposes the API key to browsers).
 */
export function signBunnyTusUpload({ libraryId, apiKey, videoGuid, expiresAtUnix }) {
  return crypto
    .createHash("sha256")
    .update(`${libraryId}${apiKey}${expiresAtUnix}${videoGuid}`, "utf8")
    .digest("hex");
}

export async function createBunnyStreamUpload({
  title,
  libraryId = process.env.BUNNY_STREAM_LIBRARY_ID,
  apiKey = process.env.BUNNY_STREAM_API_KEY,
  cdnHostname = process.env.BUNNY_STREAM_CDN_HOSTNAME,
  expiresInSeconds = 900,
  fetchImpl = fetch,
}) {
  const libId = String(libraryId || "").trim();
  const key = String(apiKey || "").trim();
  if (!libId || !key) {
    throw new Error("BUNNY_STREAM_LIBRARY_ID and BUNNY_STREAM_API_KEY are required");
  }

  const res = await fetchImpl(
    `https://video.bunnycdn.com/library/${encodeURIComponent(libId)}/videos`,
    {
      method: "POST",
      headers: {
        AccessKey: key,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({ title: String(title || "Streamy Video").slice(0, 180) }),
      signal: AbortSignal.timeout(8000),
    },
  );
  if (!res.ok) {
    throw new Error(`Bunny Stream create-video failed (${res.status})`);
  }
  const data = await res.json();
  const videoGuid = String(data?.guid || "").trim();
  if (!videoGuid) {
    throw new Error("Bunny Stream did not return a video guid");
  }

  const expiresAtUnix = Math.floor(Date.now() / 1000) + Math.max(60, Math.floor(expiresInSeconds));
  const signature = signBunnyTusUpload({
    libraryId: libId,
    apiKey: key,
    videoGuid,
    expiresAtUnix,
  });

  return {
    provider: "bunny-stream",
    videoGuid,
    libraryId: libId,
    storageKey: `bunny/${libId}/${videoGuid}`,
    playbackUrl: buildBunnyHlsUrl(videoGuid, cdnHostname),
    tusEndpoint: BUNNY_TUS_UPLOAD_ENDPOINT,
    tusHeaders: {
      AuthorizationSignature: signature,
      AuthorizationExpire: String(expiresAtUnix),
      VideoId: videoGuid,
      LibraryId: libId,
    },
    expiresInSeconds,
    maxBytes: getMaxUploadBytes(),
    allowedContentTypes: ALLOWED_VIDEO_CONTENT_TYPES,
  };
}

export async function createCloudflareStreamUpload({
  accountId = process.env.CLOUDFLARE_ACCOUNT_ID,
  apiToken = process.env.CLOUDFLARE_STREAM_API_TOKEN,
  customerSubdomain = process.env.CLOUDFLARE_STREAM_CUSTOMER_SUBDOMAIN,
  maxDurationSeconds = 7200,
  expiresInSeconds = 900,
  fetchImpl = fetch,
}) {
  const acct = String(accountId || "").trim();
  const token = String(apiToken || "").trim();
  if (!acct || !token) {
    throw new Error("CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_STREAM_API_TOKEN are required");
  }

  const expiry = new Date(Date.now() + Math.max(60, Math.floor(expiresInSeconds)) * 1000).toISOString();
  const res = await fetchImpl(
    `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(acct)}/stream/direct_upload`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        maxDurationSeconds: Math.max(60, Math.floor(Number(maxDurationSeconds) || 7200)),
        expiry,
      }),
      signal: AbortSignal.timeout(8000),
    },
  );
  if (!res.ok) {
    throw new Error(`Cloudflare Stream direct_upload failed (${res.status})`);
  }
  const json = await res.json();
  const uid = String(json?.result?.uid || "").trim();
  const uploadUrl = String(json?.result?.uploadURL || "").trim();
  if (!uid || !uploadUrl) {
    throw new Error("Cloudflare Stream did not return uid/uploadURL");
  }

  return {
    provider: "cloudflare-stream",
    videoUid: uid,
    storageKey: `cf-stream/${uid}`,
    uploadUrl,
    playbackUrl: buildCloudflareStreamHlsUrl(uid, customerSubdomain),
    expiresInSeconds,
    maxBytes: getMaxUploadBytes(),
    allowedContentTypes: ALLOWED_VIDEO_CONTENT_TYPES,
  };
}
