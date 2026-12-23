export const ALLOWED_VIDEO_EXTENSIONS_RE = /\.(mp4|webm|mov|mkv)$/i;

export const ALLOWED_VIDEO_CONTENT_TYPES = [
  "video/mp4",
  "video/webm",
  "video/quicktime",
  "video/x-matroska",
];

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
