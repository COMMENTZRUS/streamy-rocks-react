import { isSafeMediaUrl } from "../security/url.js";

/**
 * Resolve a browser-playable HTTPS URL for `<video src>`.
 * Rejects non-HTTPS, localhost, private/metadata IPs, and raw non-URL storage keys.
 */
export function getPlaybackSrc(video) {
  if (!video) return "";
  const blobUrl = String(video.blob_url || video.blobUrl || "").trim();
  if (blobUrl && isSafeMediaUrl(blobUrl)) return blobUrl;
  const storageKey = String(video.storage_key || video.storageKey || "").trim();
  if (storageKey && isSafeMediaUrl(storageKey)) return storageKey;
  return "";
}
