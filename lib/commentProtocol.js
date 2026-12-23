import {
  COMMENT_SCHEMA,
  CommentProtocolClient,
  PROTOCOL_NAME,
  ProtocolHttpError,
  attachSignature,
  buildSignatureMessage,
  buildSignatureMessageV2,
  buildUnsignedComment,
  computeTargetHash,
  computeTargetHashAsync,
  isValidSolanaAddress,
  normalizeUrlTarget,
  validateClientBaseUrl,
  validateCustomIndexerOrigin,
  verifyArweaveDaProof,
  verifyCommentLocally,
  verifyCommentSignature,
  verifyCommentTreeLocally,
  verifyEpochTallyReceipt,
  verifyMerkleProofLocally,
} from "@commentzrus/protocol-sdk";

export const STREAMY_APP_ID = "streamy";
export const FALLBACK_COMMENT_PROTOCOL_ORIGIN = "https://www.commentprotocol.com";
export const DEFAULT_COMMENT_PROTOCOL_DOMAIN =
  process.env.NEXT_PUBLIC_COMMENT_PROTOCOL_DOMAIN || "streamy.rocks";

/**
 * Validates and normalizes the configured Comment Protocol origin using the SDK's
 * SSRF-safe origin validator, falling back to the canonical production origin.
 *
 * @param {string} [rawOrigin]
 * @returns {string}
 */
export function resolveCommentProtocolOrigin(
  rawOrigin = process.env.NEXT_PUBLIC_COMMENT_PROTOCOL_ORIGIN || FALLBACK_COMMENT_PROTOCOL_ORIGIN,
) {
  const allowDevLocalhost = process.env.NODE_ENV !== "production";
  const validated = validateCustomIndexerOrigin(String(rawOrigin || "").trim(), {
    allowDevLocalhost,
  });
  return validated || FALLBACK_COMMENT_PROTOCOL_ORIGIN;
}

/**
 * Builds a canonical Comment Protocol URL target for a Streamy video watch page.
 *
 * @param {string} videoId
 * @param {string} [domain]
 * @returns {{ type: "url", id: string }}
 */
export function buildVideoCommentTarget(videoId, domain = DEFAULT_COMMENT_PROTOCOL_DOMAIN) {
  const safeDomain = String(domain || DEFAULT_COMMENT_PROTOCOL_DOMAIN)
    .trim()
    .replace(/^https?:\/\//i, "")
    .replace(/\/+$/, "");
  const safeVideoId = encodeURIComponent(String(videoId || "").trim());
  const canonicalUrl = normalizeUrlTarget(`https://${safeDomain}/watch/${safeVideoId}`);
  return {
    type: "url",
    id: canonicalUrl,
  };
}

/**
 * Computes the canonical Comment Protocol `target_hash` for a Streamy video page.
 *
 * @param {string} videoId
 * @param {string} [domain]
 * @returns {string}
 */
export function computeVideoTargetHash(videoId, domain = DEFAULT_COMMENT_PROTOCOL_DOMAIN) {
  const target = buildVideoCommentTarget(videoId, domain);
  return computeTargetHash(target.type, target.id);
}

/**
 * Creates a typed Comment Protocol v1 HTTP client scoped to Streamy.
 *
 * @param {string} [baseUrl]
 * @param {import("@commentzrus/protocol-sdk").CommentProtocolClientOptions} [options]
 * @returns {CommentProtocolClient}
 */
export function createStreamyCommentClient(baseUrl, options) {
  const origin = resolveCommentProtocolOrigin(baseUrl);
  const allowInsecureHttp = process.env.NODE_ENV !== "production" && origin.startsWith("http://");
  const normalized = validateClientBaseUrl(origin, allowInsecureHttp);
  return new CommentProtocolClient(normalized, STREAMY_APP_ID, {
    allowInsecureHttp,
    ...options,
  });
}

export {
  COMMENT_SCHEMA,
  CommentProtocolClient,
  PROTOCOL_NAME,
  ProtocolHttpError,
  attachSignature,
  buildSignatureMessage,
  buildSignatureMessageV2,
  buildUnsignedComment,
  computeTargetHash,
  computeTargetHashAsync,
  isValidSolanaAddress,
  normalizeUrlTarget,
  validateClientBaseUrl,
  validateCustomIndexerOrigin,
  verifyArweaveDaProof,
  verifyCommentLocally,
  verifyCommentSignature,
  verifyCommentTreeLocally,
  verifyEpochTallyReceipt,
  verifyMerkleProofLocally,
};
