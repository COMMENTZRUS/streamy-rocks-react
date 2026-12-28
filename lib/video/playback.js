import { isSafeMediaUrl } from "../security/url.js";
import {
  buildBunnyHlsUrl,
  buildCloudflareStreamHlsUrl,
  buildR2PublicUrl,
} from "./upload.js";

const BUNNY_KEY_RE = /^(?:bunny\/[^/]+\/|bunny-stream\/)([a-zA-Z0-9_-]{6,128})$/i;
const CF_STREAM_KEY_RE = /^cf-stream\/([a-zA-Z0-9_-]{6,128})$/i;
const R2_KEY_RE = /^r2\/([a-zA-Z0-9._/-]{1,512})$/i;
const SAFE_RELATIVE_OBJECT_KEY_RE = /^[a-zA-Z0-9._/-]{1,512}$/;

export function isHlsUrl(url) {
  const raw = String(url || "").trim();
  if (!raw) return false;
  try {
    const parsed = new URL(raw);
    return parsed.pathname.toLowerCase().endsWith(".m3u8");
  } catch {
    return /\.m3u8(\?.*)?$/i.test(raw);
  }
}

function detectProviderFromUrl(url) {
  try {
    const host = new URL(url).hostname.toLowerCase();
    if (host.endsWith(".b-cdn.net")) return "bunny-stream";
    if (host.endsWith(".cloudflarestream.com")) return "cloudflare-stream";
    if (host.endsWith(".r2.dev") || host.endsWith(".r2.cloudflarestorage.com")) return "cloudflare-r2";
    if (host.endsWith(".blob.vercel-storage.com")) return "vercel-blob";
    return "cdn";
  } catch {
    return "unknown";
  }
}

/**
 * Resolves a browser-playable HTTPS playback source (preferring Bunny Stream HLS,
 * Cloudflare Stream HLS, or Cloudflare R2/CDN URLs, with explicit legacy Vercel Blob fallback).
 * Rejects non-HTTPS, localhost, private/metadata IPs, and unresolved raw storage keys.
 */
export function resolvePlaybackSource(video, env = process.env) {
  if (!video) {
    return { src: "", isHls: false, mimeType: "", provider: "none" };
  }

  const hlsUrl = String(video.hls_url || video.hlsUrl || "").trim();
  if (hlsUrl && isSafeMediaUrl(hlsUrl)) {
    return {
      src: hlsUrl,
      isHls: true,
      mimeType: "application/x-mpegURL",
      provider: detectProviderFromUrl(hlsUrl),
    };
  }

  const storageKey = String(video.storage_key || video.storageKey || "").trim();
  const blobUrl = String(video.blob_url || video.blobUrl || "").trim();
  const bunnyCdnHost = String(env?.BUNNY_STREAM_CDN_HOSTNAME || "").trim();
  const cfSubdomain = String(env?.CLOUDFLARE_STREAM_CUSTOMER_SUBDOMAIN || "").trim();
  const r2PublicBase = String(
    env?.CLOUDFLARE_R2_PUBLIC_BASE_URL || env?.NEXT_PUBLIC_VIDEO_CDN_BASE_URL || "",
  ).trim();

  // 1. Bunny Stream HLS ABR (explicit bunny_video_id or storage_key like bunny/<lib>/<guid>)
  const explicitBunnyId = String(video.bunny_video_id || video.bunnyVideoId || "").trim();
  const bunnyMatch = !explicitBunnyId ? storageKey.match(BUNNY_KEY_RE) : null;
  const bunnyGuid = explicitBunnyId || bunnyMatch?.[1] || "";
  if (bunnyGuid && bunnyCdnHost) {
    const url = buildBunnyHlsUrl(bunnyGuid, bunnyCdnHost);
    if (url) {
      return {
        src: url,
        isHls: true,
        mimeType: "application/x-mpegURL",
        provider: "bunny-stream",
      };
    }
  }

  // 2. Cloudflare Stream HLS ABR (explicit cloudflare_stream_id or storage_key like cf-stream/<uid>)
  const explicitCfId = String(video.cloudflare_stream_id || video.cloudflareStreamId || "").trim();
  const cfMatch = !explicitCfId ? storageKey.match(CF_STREAM_KEY_RE) : null;
  const cfUid = explicitCfId || cfMatch?.[1] || "";
  if (cfUid && cfSubdomain) {
    const url = buildCloudflareStreamHlsUrl(cfUid, cfSubdomain);
    if (url) {
      return {
        src: url,
        isHls: true,
        mimeType: "application/x-mpegURL",
        provider: "cloudflare-stream",
      };
    }
  }

  // 3. Cloudflare R2 / custom video CDN base URL for r2/... keys or relative storage keys without blobUrl
  if (r2PublicBase && storageKey && !/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(storageKey)) {
    const isExplicitR2Key = R2_KEY_RE.test(storageKey);
    const isSafeRelativeKey =
      !storageKey.includes("..") && SAFE_RELATIVE_OBJECT_KEY_RE.test(storageKey);
    if (isExplicitR2Key || (!blobUrl && isSafeRelativeKey)) {
      const url = buildR2PublicUrl(storageKey, r2PublicBase);
      if (url) {
        const hls = isHlsUrl(url);
        return {
          src: url,
          isHls: hls,
          mimeType: hls ? "application/x-mpegURL" : "video/mp4",
          provider: "cloudflare-r2",
        };
      }
    }
  }

  // 4. Stored safe HTTPS URL (Bunny/Cloudflare/CDN or legacy Vercel Blob fallback)
  if (blobUrl && isSafeMediaUrl(blobUrl)) {
    const hls = isHlsUrl(blobUrl);
    return {
      src: blobUrl,
      isHls: hls,
      mimeType: hls ? "application/x-mpegURL" : "video/mp4",
      provider: detectProviderFromUrl(blobUrl),
    };
  }

  if (storageKey && isSafeMediaUrl(storageKey)) {
    const hls = isHlsUrl(storageKey);
    return {
      src: storageKey,
      isHls: hls,
      mimeType: hls ? "application/x-mpegURL" : "video/mp4",
      provider: detectProviderFromUrl(storageKey),
    };
  }

  return { src: "", isHls: false, mimeType: "", provider: "none" };
}

/**
 * Resolve a browser-playable HTTPS URL for `<video src>`.
 * Rejects non-HTTPS, localhost, private/metadata IPs, and raw non-URL storage keys.
 */
export function getPlaybackSrc(video, env = process.env) {
  return resolvePlaybackSource(video, env).src;
}
