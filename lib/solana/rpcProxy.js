import { buildRateLimitHeaders, getClientIp, rateLimit } from "../rateLimit.js";

export const MAX_RPC_BODY_BYTES = 32 * 1024; // 32 KB
export const MAX_RPC_BATCH_SIZE = 3;
export const DEFAULT_UPSTREAM_TIMEOUT_MS = 12_000;

export const ALLOWED_SOLANA_RPC_METHODS = new Set([
  "getLatestBlockhash",
  "getAccountInfo",
  "getMultipleAccounts",
  "getBalance",
  "getTokenAccountsByOwner",
  "getParsedTokenAccountsByOwner",
  "getTokenAccountBalance",
  "getSignatureStatuses",
  "getTransaction",
  "sendTransaction",
  "simulateTransaction",
  "getSlot",
  "getEpochInfo",
]);

const MAINNET_PUBLIC_FALLBACKS = [
  "https://api.mainnet-beta.solana.com",
  "https://solana-rpc.publicnode.com",
];

const DEVNET_PUBLIC_FALLBACKS = ["https://api.devnet.solana.com"];

/**
 * Strips API keys / Helius URLs from any string before it can leave the server.
 */
export function redactRpcSecrets(text) {
  let out = String(text ?? "");
  out = out.replace(/([?&](?:api[-_]?key|apikey|key|token)=)[^&\s"'<>]+/gi, "$1[REDACTED]");
  out = out.replace(/(https?:\/\/[^/\s"'<>]*helius-rpc\.com[^\s"'<>]*)/gi, "https://[REDACTED-RPC]");
  return out;
}

export function normalizeRequestedSolanaNetwork(raw) {
  const s = String(raw || "").trim().toLowerCase();
  if (s === "mainnet" || s === "mainnet-beta") return "mainnet-beta";
  if (s === "devnet") return "devnet";
  return "";
}

export function resolveDefaultSolanaNetwork() {
  const explicit = normalizeRequestedSolanaNetwork(
    process.env.SOLANA_CLUSTER ||
      process.env.SOLANA_NETWORK ||
      process.env.NEXT_PUBLIC_SOLANA_NETWORK ||
      "",
  );
  if (explicit) return explicit;

  const configuredUrl = String(process.env.SOLANA_RPC_URL || "").trim().toLowerCase();
  if (configuredUrl.includes("devnet")) return "devnet";
  if (configuredUrl.includes("mainnet")) return "mainnet-beta";

  return process.env.NODE_ENV === "production" ? "mainnet-beta" : "devnet";
}

function inferNetworkFromRpcUrl(url) {
  const lower = String(url || "").trim().toLowerCase();
  if (!lower) return "";
  if (lower.includes("devnet")) return "devnet";
  if (lower.includes("mainnet")) return "mainnet-beta";
  return "";
}

/**
 * Resolves ordered upstream Solana RPC URLs:
 *   1. Server-side `SOLANA_RPC_URL` (e.g. Helius key) when compatible with requested network
 *   2. Optional `SOLANA_DEVNET_RPC_URL` when devnet is requested
 *   3. Public mainnet-beta / devnet fallbacks
 */
export function getUpstreamRpcCandidates(requestedNetwork = "") {
  const network = normalizeRequestedSolanaNetwork(requestedNetwork) || resolveDefaultSolanaNetwork();
  const primary = String(process.env.SOLANA_RPC_URL || "").trim();
  const primaryInferred = inferNetworkFromRpcUrl(primary);
  const devnetOverride = String(process.env.SOLANA_DEVNET_RPC_URL || "").trim();

  const candidates = [];
  if (network === "devnet") {
    if (devnetOverride) candidates.push(devnetOverride);
    if (primary && (!primaryInferred || primaryInferred === "devnet")) {
      candidates.push(primary);
    }
    candidates.push(...DEVNET_PUBLIC_FALLBACKS);
  } else {
    if (primary && (!primaryInferred || primaryInferred === "mainnet-beta")) {
      candidates.push(primary);
    }
    candidates.push(...MAINNET_PUBLIC_FALLBACKS);
  }

  return [...new Set(candidates.filter(Boolean))];
}

export function getAllowedSameOrigins(req) {
  const origins = new Set();
  try {
    const u = new URL(req.url);
    if (u.origin && u.origin !== "null") origins.add(u.origin.toLowerCase());
  } catch {
    // ignore invalid req.url
  }

  const forwardedHost = (req.headers.get("x-forwarded-host") || req.headers.get("host") || "")
    .split(",")[0]
    .trim();
  const forwardedProto = (req.headers.get("x-forwarded-proto") || "https")
    .split(",")[0]
    .trim()
    .toLowerCase();
  if (forwardedHost && /^[a-z0-9.-]+(:\d+)?$/i.test(forwardedHost)) {
    const proto = forwardedProto === "http" ? "http" : "https";
    origins.add(`${proto}://${forwardedHost.toLowerCase()}`);
    if (proto === "https") origins.add(`http://${forwardedHost.toLowerCase()}`);
  }

  const configuredAppUrl = String(process.env.NEXT_PUBLIC_APP_URL || "").trim();
  if (configuredAppUrl) {
    try {
      const appOrigin = new URL(configuredAppUrl).origin.toLowerCase();
      if (appOrigin && appOrigin !== "null") origins.add(appOrigin);
    } catch {
      // ignore invalid NEXT_PUBLIC_APP_URL
    }
  }
  return origins;
}

export function isVerifiedSameOrigin(req) {
  const allowed = getAllowedSameOrigins(req);
  if (allowed.size === 0) return false;

  const originHeader = String(req.headers.get("origin") || "").trim();
  if (originHeader) {
    try {
      return allowed.has(new URL(originHeader).origin.toLowerCase());
    } catch {
      return false;
    }
  }

  const refererHeader = String(req.headers.get("referer") || "").trim();
  if (refererHeader) {
    try {
      return allowed.has(new URL(refererHeader).origin.toLowerCase());
    } catch {
      return false;
    }
  }

  return false;
}

export function sanitizedRpcErrorBody(status, id = null) {
  let message = "Solana RPC upstream unavailable";
  let code = -32000;
  if (status === 429) {
    message = "Solana RPC rate limit reached — please retry shortly";
    code = 429;
  } else if (status === 400) {
    message = "Invalid Solana RPC request";
    code = -32600;
  } else if (status === 401 || status === 403) {
    message = "Solana RPC upstream rejected the request";
    code = -32001;
  }
  return JSON.stringify({
    jsonrpc: "2.0",
    error: { code, message },
    id,
  });
}

function sanitizeJsonRpcObject(parsed) {
  if (Array.isArray(parsed)) {
    return parsed.map((entry) => sanitizeJsonRpcObject(entry));
  }
  if (!parsed || typeof parsed !== "object") return parsed;
  if (parsed.error && typeof parsed.error === "object") {
    const cleanErr = {
      code: Number.isFinite(Number(parsed.error.code)) ? Number(parsed.error.code) : -32000,
      message: redactRpcSecrets(parsed.error.message || "Solana RPC error"),
    };
    if (typeof parsed.error.data === "string") {
      cleanErr.data = redactRpcSecrets(parsed.error.data);
    } else if (parsed.error.data !== undefined) {
      cleanErr.data = parsed.error.data;
    }
    return { ...parsed, error: cleanErr };
  }
  return parsed;
}

function jsonResponse(body, status, extraHeaders = {}) {
  const serialized = typeof body === "string" ? body : JSON.stringify(body);
  return new Response(serialized, {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      ...extraHeaders,
    },
  });
}

/**
 * Core hardened server-side Solana JSON-RPC proxy handler.
 * Enforces same-origin or valid session, sliding-window rate limit,
 * 32 KB body cap, method allowlist, server-side Helius upstream priority,
 * fallback retries, and full secret-redacted error sanitization.
 */
export async function handleSolanaRpcRequest(
  req,
  {
    getSession,
    fetchImpl = fetch,
    rateLimitStore,
    useUpstash = true,
    timeoutMs = DEFAULT_UPSTREAM_TIMEOUT_MS,
  } = {},
) {
  let session = null;
  if (typeof getSession === "function") {
    try {
      session = await getSession();
    } catch {
      session = null;
    }
  }
  const sessionActor = session?.userId || session?.privyUserId || "";
  const hasSession = Boolean(sessionActor);

  if (!hasSession && !isVerifiedSameOrigin(req)) {
    return jsonResponse(
      { jsonrpc: "2.0", error: { code: -32001, message: "Unauthorized RPC request" }, id: null },
      403,
    );
  }

  const limit = hasSession ? 120 : 60;
  const rlKey = hasSession
    ? `sol_rpc:user:${sessionActor}`
    : `sol_rpc:ip:${getClientIp(req)}`;
  const rlResult = await rateLimit(rlKey, {
    limit,
    windowMs: 60_000,
    ...(rateLimitStore ? { store: rateLimitStore } : {}),
    useUpstash,
  });
  const rlHeaders = buildRateLimitHeaders(rlResult);
  if (!rlResult.success) {
    return jsonResponse(
      { jsonrpc: "2.0", error: { code: 429, message: "Rate limit exceeded" }, id: null },
      429,
      rlHeaders,
    );
  }

  const contentLength = Number(req.headers.get("content-length") || 0);
  if (Number.isFinite(contentLength) && contentLength > MAX_RPC_BODY_BYTES) {
    return jsonResponse(
      { jsonrpc: "2.0", error: { code: -32600, message: "Request body exceeds 32KB limit" }, id: null },
      413,
      rlHeaders,
    );
  }

  let rawText = "";
  try {
    rawText = await req.text();
  } catch {
    return jsonResponse(
      { jsonrpc: "2.0", error: { code: -32700, message: "Failed to read request body" }, id: null },
      400,
      rlHeaders,
    );
  }

  if (Buffer.byteLength(rawText, "utf8") > MAX_RPC_BODY_BYTES) {
    return jsonResponse(
      { jsonrpc: "2.0", error: { code: -32600, message: "Request body exceeds 32KB limit" }, id: null },
      413,
      rlHeaders,
    );
  }

  let payload;
  try {
    payload = JSON.parse(rawText);
  } catch {
    return jsonResponse(
      { jsonrpc: "2.0", error: { code: -32700, message: "Invalid JSON body" }, id: null },
      400,
      rlHeaders,
    );
  }

  const items = Array.isArray(payload) ? payload : [payload];
  if (items.length === 0 || items.length > MAX_RPC_BATCH_SIZE) {
    return jsonResponse(
      {
        jsonrpc: "2.0",
        error: {
          code: -32600,
          message: `Invalid JSON-RPC request (max batch size ${MAX_RPC_BATCH_SIZE})`,
        },
        id: null,
      },
      400,
      rlHeaders,
    );
  }

  for (const item of items) {
    const method = String(item?.method || "");
    if (!item || typeof item !== "object" || !ALLOWED_SOLANA_RPC_METHODS.has(method)) {
      return jsonResponse(
        {
          jsonrpc: "2.0",
          error: { code: -32601, message: `Method not allowed: ${method.slice(0, 64)}` },
          id: item?.id ?? null,
        },
        403,
        rlHeaders,
      );
    }
  }

  let requestedNetwork = "";
  try {
    const u = new URL(req.url);
    requestedNetwork = u.searchParams.get("network") || u.searchParams.get("cluster") || "";
  } catch {
    // ignore
  }

  const reqId = Array.isArray(payload) ? null : payload?.id ?? null;
  const candidates = getUpstreamRpcCandidates(requestedNetwork);
  let lastStatus = 502;

  for (const url of candidates) {
    try {
      const upstream = await fetchImpl(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(timeoutMs),
      });
      const text = await upstream.text();
      if (upstream.ok) {
        try {
          const parsed = JSON.parse(text);
          const sanitized = sanitizeJsonRpcObject(parsed);
          return jsonResponse(sanitized, 200, rlHeaders);
        } catch {
          lastStatus = 502;
          continue;
        }
      }
      lastStatus = upstream.status;
      if (
        upstream.status !== 401 &&
        upstream.status !== 403 &&
        upstream.status !== 429 &&
        upstream.status < 500
      ) {
        break;
      }
    } catch {
      // Never leak raw err.message or private RPC URLs/API keys to clients
      lastStatus = 504;
    }
  }

  const safeStatus = lastStatus >= 400 && lastStatus < 600 ? lastStatus : 502;
  return jsonResponse(sanitizedRpcErrorBody(safeStatus, reqId), safeStatus, rlHeaders);
}
