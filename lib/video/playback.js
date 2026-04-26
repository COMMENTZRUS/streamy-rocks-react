/** Resolve a browser-playable URL for `<video src>`. */
export function getPlaybackSrc(video) {
  if (!video) return "";
  const u = video.blob_url || video.blobUrl;
  if (u && /^https?:\/\//i.test(String(u))) return String(u);
  const sk = video.storage_key || video.storageKey;
  if (sk && /^https?:\/\//i.test(String(sk))) return String(sk);
  return sk ? String(sk) : "";
}
