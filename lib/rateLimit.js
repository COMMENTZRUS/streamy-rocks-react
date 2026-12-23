import crypto from "node:crypto";
import { Ratelimit } from "@upstash/ratelimit";
import { Redis } from "@upstash/redis";

const DEFAULT_LIMIT = 60;
const DEFAULT_WINDOW_MS = 60_000;
const DEFAULT_PREFIX = "streamy:rl";
const DEFAULT_MAX_MEMORY_KEYS = 10_000;

/** @type {Redis | null} */
let cachedRedisClient = null;
/** @type {string} */
let cachedRedisSignature = "";
/** @type {Map<string, Ratelimit>} */
const upstashLimiters = new Map();
let warnedUpstashFallback = false;

/**
 * Checks whether Upstash Redis REST credentials are configured.
 *
 * @returns {boolean}
 */
export function isUpstashRateLimitConfigured() {
  return Boolean(
    String(process.env.UPSTASH_REDIS_REST_URL || "").trim() &&
      String(process.env.UPSTASH_REDIS_REST_TOKEN || "").trim(),
  );
}

function formatDurationMs(windowMs) {
  const safeMs = Math.max(1000, Math.floor(Number(windowMs) || DEFAULT_WINDOW_MS));
  if (safeMs % 1000 === 0) {
    return `${safeMs / 1000} s`;
  }
  return `${safeMs} ms`;
}

function getUpstashLimiter(limit, windowMs, prefix) {
  const url = String(process.env.UPSTASH_REDIS_REST_URL || "").trim();
  const token = String(process.env.UPSTASH_REDIS_REST_TOKEN || "").trim();
  if (!url || !token) return null;

  const signature = `${url}|${token}`;
  if (!cachedRedisClient || cachedRedisSignature !== signature) {
    cachedRedisClient = new Redis({ url, token });
    cachedRedisSignature = signature;
    upstashLimiters.clear();
  }

  const cacheKey = `${prefix}:${limit}:${windowMs}`;
  let limiter = upstashLimiters.get(cacheKey);
  if (!limiter) {
    limiter = new Ratelimit({
      redis: cachedRedisClient,
      limiter: Ratelimit.slidingWindow(limit, formatDurationMs(windowMs)),
      prefix,
      analytics: false,
    });
    upstashLimiters.set(cacheKey, limiter);
  }
  return limiter;
}

/**
 * Creates a bounded in-memory sliding-window rate limiter store.
 * Used automatically when Upstash Redis credentials are absent (local dev, CI, builds)
 * or as a resilient fallback if Redis is transiently unreachable.
 *
 * @param {{ maxKeys?: number }} [options]
 */
export function createMemorySlidingWindowStore({ maxKeys = DEFAULT_MAX_MEMORY_KEYS } = {}) {
  /** @type {Map<string, { timestamps: number[], windowMs: number }>} */
  const buckets = new Map();

  function pruneExpired(now) {
    for (const [k, entry] of buckets.entries()) {
      const cutoff = now - entry.windowMs;
      const active = entry.timestamps.filter((ts) => ts > cutoff);
      if (active.length === 0) {
        buckets.delete(k);
      } else {
        entry.timestamps = active;
      }
    }
  }

  function evictOverflow() {
    while (buckets.size > maxKeys) {
      const oldestKey = buckets.keys().next().value;
      if (oldestKey === undefined) break;
      buckets.delete(oldestKey);
    }
  }

  /**
   * @param {string} key
   * @param {number} limit
   * @param {number} windowMs
   * @param {number} [now]
   */
  function consume(key, limit, windowMs, now = Date.now()) {
    const safeLimit = Math.max(1, Math.floor(Number(limit) || DEFAULT_LIMIT));
    const safeWindowMs = Math.max(1, Math.floor(Number(windowMs) || DEFAULT_WINDOW_MS));
    const cutoff = now - safeWindowMs;

    const existing = buckets.get(key);
    const active = existing ? existing.timestamps.filter((ts) => ts > cutoff) : [];

    if (active.length >= safeLimit) {
      // Refresh entry with pruned timestamps without adding a new hit
      buckets.delete(key);
      buckets.set(key, { timestamps: active, windowMs: safeWindowMs });
      const reset = active[0] + safeWindowMs;
      const retryAfterSeconds = Math.max(1, Math.ceil((reset - now) / 1000));
      return {
        success: false,
        limit: safeLimit,
        remaining: 0,
        reset,
        retryAfterSeconds,
        source: "memory",
      };
    }

    active.push(now);
    buckets.delete(key);
    buckets.set(key, { timestamps: active, windowMs: safeWindowMs });

    if (buckets.size > maxKeys) {
      pruneExpired(now);
      evictOverflow();
    }

    const reset = active[0] + safeWindowMs;
    return {
      success: true,
      limit: safeLimit,
      remaining: Math.max(0, safeLimit - active.length),
      reset,
      retryAfterSeconds: 0,
      source: "memory",
    };
  }

  return {
    consume,
    clear: () => buckets.clear(),
    size: () => buckets.size,
  };
}

const defaultMemoryStore = createMemorySlidingWindowStore();

export function resetMemoryRateLimitStore() {
  defaultMemoryStore.clear();
}

/**
 * Extracts best-effort client IP, preferring trusted edge headers (`x-vercel-forwarded-for`,
 * `cf-connecting-ip`, `x-real-ip`) before falling back to `x-forwarded-for`.
 *
 * @param {Request} req
 * @returns {string}
 */
export function getClientIp(req) {
  const headers = req?.headers;
  if (!headers || typeof headers.get !== "function") return "unknown";
  const vercelForwarded = headers.get("x-vercel-forwarded-for");
  if (vercelForwarded) {
    const first = vercelForwarded.split(",")[0]?.trim();
    if (first) return first;
  }
  const cfIp = headers.get("cf-connecting-ip")?.trim();
  if (cfIp) return cfIp;
  const realIp = headers.get("x-real-ip")?.trim();
  if (realIp) return realIp;
  const forwarded = headers.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first;
  }
  return "unknown";
}

/**
 * Computes a salted HMAC-SHA256 hash of a client IP so raw IPs are never stored in logs or tables.
 *
 * @param {string} ip
 * @returns {string}
 */
export function hashClientIp(ip) {
  const normalized = String(ip || "unknown").trim() || "unknown";
  const key = String(
    process.env.IP_HASH_SECRET || process.env.SESSION_SECRET || "streamy-ip-hash-dev-salt",
  );
  return crypto.createHmac("sha256", key).update(normalized, "utf8").digest("hex");
}

/**
 * Evaluates a sliding-window rate limit for `key`.
 * Uses Upstash Redis when `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` are set,
 * falling back cleanly to the bounded in-memory sliding window otherwise.
 *
 * @param {string} key
 * @param {{
 *   limit?: number,
 *   windowMs?: number,
 *   prefix?: string,
 *   now?: number,
 *   store?: ReturnType<typeof createMemorySlidingWindowStore>,
 *   useUpstash?: boolean,
 * }} [options]
 */
export async function rateLimit(
  key,
  {
    limit = DEFAULT_LIMIT,
    windowMs = DEFAULT_WINDOW_MS,
    prefix = DEFAULT_PREFIX,
    now = Date.now(),
    store = defaultMemoryStore,
    useUpstash = true,
  } = {},
) {
  const safeKey = String(key || "anonymous");
  const safeLimit = Math.max(1, Math.floor(Number(limit) || DEFAULT_LIMIT));
  const safeWindowMs = Math.max(1, Math.floor(Number(windowMs) || DEFAULT_WINDOW_MS));

  if (useUpstash && isUpstashRateLimitConfigured()) {
    try {
      const limiter = getUpstashLimiter(safeLimit, safeWindowMs, prefix);
      if (limiter) {
        const res = await limiter.limit(safeKey);
        const resetMs = Number(res.reset) || now + safeWindowMs;
        const retryAfterSeconds = res.success
          ? 0
          : Math.max(1, Math.ceil((resetMs - Date.now()) / 1000));
        return {
          success: Boolean(res.success),
          limit: Number(res.limit ?? safeLimit),
          remaining: Math.max(0, Number(res.remaining ?? 0)),
          reset: resetMs,
          retryAfterSeconds,
          source: "upstash",
        };
      }
    } catch (err) {
      if (!warnedUpstashFallback) {
        warnedUpstashFallback = true;
        console.warn(
          "[streamy] Upstash rate limit unavailable; falling back to in-memory sliding window:",
          err?.message || err,
        );
      }
    }
  }

  return store.consume(`${prefix}:${safeKey}`, safeLimit, safeWindowMs, now);
}

/**
 * Builds standard HTTP rate-limit headers (`X-RateLimit-*` + `Retry-After` when rejected).
 *
 * @param {{ success: boolean, limit: number, remaining: number, reset: number, retryAfterSeconds?: number }} result
 * @returns {Record<string, string>}
 */
export function buildRateLimitHeaders(result) {
  const headers = {
    "X-RateLimit-Limit": String(result.limit),
    "X-RateLimit-Remaining": String(Math.max(0, result.remaining)),
    "X-RateLimit-Reset": String(Math.ceil(result.reset / 1000)),
  };
  if (!result.success) {
    const retryAfter = Math.max(
      1,
      Number(result.retryAfterSeconds) || Math.ceil((result.reset - Date.now()) / 1000),
    );
    headers["Retry-After"] = String(retryAfter);
  }
  return headers;
}

/**
 * Builds a standard `429 Too Many Requests` JSON response with rate-limit headers.
 *
 * @param {{ success: boolean, limit: number, remaining: number, reset: number, retryAfterSeconds?: number }} result
 * @param {string} [message]
 * @returns {Response}
 */
export function rateLimitResponse(result, message = "Rate limit exceeded") {
  return new Response(
    JSON.stringify({
      ok: false,
      error: message,
      retryAfterSeconds: result.retryAfterSeconds || 1,
    }),
    {
      status: 429,
      headers: {
        "content-type": "application/json; charset=utf-8",
        ...buildRateLimitHeaders(result),
      },
    },
  );
}

/**
 * Convenience helper for Next.js API Route handlers.
 *
 * @param {Request} req
 * @param {{ route: string, limit?: number, windowMs?: number, key?: string, prefix?: string, message?: string }} options
 */
export async function enforceRateLimit(
  req,
  { route, limit = DEFAULT_LIMIT, windowMs = DEFAULT_WINDOW_MS, key, prefix = DEFAULT_PREFIX, message } = {},
) {
  const ip = getClientIp(req);
  const identifier = key || `${route || "api"}:${ip}`;
  const result = await rateLimit(identifier, { limit, windowMs, prefix });
  const headers = buildRateLimitHeaders(result);
  return {
    allowed: result.success,
    ip,
    result,
    headers,
    response: result.success ? null : rateLimitResponse(result, message),
  };
}

/**
 * Legacy-compatible async boolean helper.
 *
 * @param {string} key
 * @param {number} [limit]
 * @param {number} [windowMs]
 * @returns {Promise<boolean>}
 */
export async function checkRateLimit(key, limit = 120, windowMs = DEFAULT_WINDOW_MS) {
  const res = await rateLimit(key, { limit, windowMs });
  return res.success;
}
