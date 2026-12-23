import test from "node:test";
import assert from "node:assert/strict";
import {
  buildRateLimitHeaders,
  createMemorySlidingWindowStore,
  enforceRateLimit,
  getClientIp,
  rateLimit,
  rateLimitResponse,
  resetMemoryRateLimitStore,
} from "../lib/rateLimit.js";

test("allows requests within limit and rejects once limit is exceeded", async () => {
  const store = createMemorySlidingWindowStore();
  const baseTime = 1_700_000_000_000;

  const r1 = await rateLimit("ip:1.2.3.4", {
    limit: 3,
    windowMs: 10_000,
    now: baseTime,
    store,
    useUpstash: false,
  });
  assert.equal(r1.success, true);
  assert.equal(r1.limit, 3);
  assert.equal(r1.remaining, 2);
  assert.equal(r1.source, "memory");

  const r2 = await rateLimit("ip:1.2.3.4", {
    limit: 3,
    windowMs: 10_000,
    now: baseTime + 1_000,
    store,
    useUpstash: false,
  });
  assert.equal(r2.success, true);
  assert.equal(r2.remaining, 1);

  const r3 = await rateLimit("ip:1.2.3.4", {
    limit: 3,
    windowMs: 10_000,
    now: baseTime + 2_000,
    store,
    useUpstash: false,
  });
  assert.equal(r3.success, true);
  assert.equal(r3.remaining, 0);

  const r4 = await rateLimit("ip:1.2.3.4", {
    limit: 3,
    windowMs: 10_000,
    now: baseTime + 3_000,
    store,
    useUpstash: false,
  });
  assert.equal(r4.success, false);
  assert.equal(r4.remaining, 0);
  assert.ok(r4.retryAfterSeconds >= 1);

  const res = rateLimitResponse(r4);
  assert.equal(res.status, 429);
  assert.equal(res.headers.get("X-RateLimit-Limit"), "3");
  assert.equal(res.headers.get("X-RateLimit-Remaining"), "0");
  assert.ok(Number(res.headers.get("Retry-After")) >= 1);
  assert.ok(Number(res.headers.get("X-RateLimit-Reset")) > 0);
  const body = await res.json();
  assert.equal(body.ok, false);
  assert.match(body.error, /rate limit/i);
});

test("sliding window resets once oldest request expires", async () => {
  const store = createMemorySlidingWindowStore();
  const baseTime = 1_700_000_000_000;

  await rateLimit("user:sliding", { limit: 2, windowMs: 5_000, now: baseTime, store, useUpstash: false });
  await rateLimit("user:sliding", { limit: 2, windowMs: 5_000, now: baseTime + 2_000, store, useUpstash: false });

  const blocked = await rateLimit("user:sliding", {
    limit: 2,
    windowMs: 5_000,
    now: baseTime + 4_999,
    store,
    useUpstash: false,
  });
  assert.equal(blocked.success, false);

  // At baseTime + 5000, the first hit (baseTime) has fallen out of the 5000ms sliding window.
  const allowedAfterSlide = await rateLimit("user:sliding", {
    limit: 2,
    windowMs: 5_000,
    now: baseTime + 5_000,
    store,
    useUpstash: false,
  });
  assert.equal(allowedAfterSlide.success, true);
  assert.equal(allowedAfterSlide.remaining, 0);
});

test("isolates rate-limit buckets by key and bounds in-memory store size", async () => {
  const store = createMemorySlidingWindowStore({ maxKeys: 3 });
  const now = 1_700_000_000_000;

  await rateLimit("routeA:10.0.0.1", { limit: 1, windowMs: 60_000, now, store, useUpstash: false });
  const blockedA = await rateLimit("routeA:10.0.0.1", { limit: 1, windowMs: 60_000, now, store, useUpstash: false });
  assert.equal(blockedA.success, false);

  const allowedB = await rateLimit("routeA:10.0.0.2", { limit: 1, windowMs: 60_000, now, store, useUpstash: false });
  assert.equal(allowedB.success, true);

  const allowedRouteB = await rateLimit("routeB:10.0.0.1", { limit: 1, windowMs: 60_000, now, store, useUpstash: false });
  assert.equal(allowedRouteB.success, true);

  await rateLimit("routeC:10.0.0.3", { limit: 1, windowMs: 60_000, now, store, useUpstash: false });
  assert.ok(store.size() <= 3, `expected store size <= 3, got ${store.size()}`);
});

test("enforceRateLimit returns 429 response with Retry-After and extracts proxy IPs", async () => {
  resetMemoryRateLimitStore();
  const prevUrl = process.env.UPSTASH_REDIS_REST_URL;
  const prevToken = process.env.UPSTASH_REDIS_REST_TOKEN;
  delete process.env.UPSTASH_REDIS_REST_URL;
  delete process.env.UPSTASH_REDIS_REST_TOKEN;

  try {
    const req = new Request("https://streamy.rocks/api/reports", {
      method: "POST",
      headers: { "x-forwarded-for": "203.0.113.42, 10.0.0.1" },
    });
    assert.equal(getClientIp(req), "203.0.113.42");

    const first = await enforceRateLimit(req, { route: "test_reports", limit: 2, windowMs: 60_000 });
    assert.equal(first.allowed, true);
    assert.equal(first.response, null);
    assert.equal(first.headers["X-RateLimit-Remaining"], "1");

    const second = await enforceRateLimit(req, { route: "test_reports", limit: 2, windowMs: 60_000 });
    assert.equal(second.allowed, true);
    assert.equal(second.headers["X-RateLimit-Remaining"], "0");

    const third = await enforceRateLimit(req, { route: "test_reports", limit: 2, windowMs: 60_000 });
    assert.equal(third.allowed, false);
    assert.ok(third.response instanceof Response);
    assert.equal(third.response.status, 429);
    assert.ok(Number(third.response.headers.get("Retry-After")) >= 1);
    assert.equal(third.response.headers.get("X-RateLimit-Limit"), "2");

    const allowedHeaders = buildRateLimitHeaders(first.result);
    assert.equal(allowedHeaders["Retry-After"], undefined);
  } finally {
    if (prevUrl !== undefined) process.env.UPSTASH_REDIS_REST_URL = prevUrl;
    if (prevToken !== undefined) process.env.UPSTASH_REDIS_REST_TOKEN = prevToken;
    resetMemoryRateLimitStore();
  }
});
