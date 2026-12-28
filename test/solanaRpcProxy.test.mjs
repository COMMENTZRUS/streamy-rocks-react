import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createMemorySlidingWindowStore } from "../lib/rateLimit.js";
import {
  ALLOWED_SOLANA_RPC_METHODS,
  MAX_RPC_BODY_BYTES,
  getUpstreamRpcCandidates,
  handleSolanaRpcRequest,
  redactRpcSecrets,
} from "../lib/solana/rpcProxy.js";
import { SOLANA_RPC_PROXY_PATH, getBrowserSolanaRpcUrl } from "../lib/revenue/splitter.js";

function withEnv(overrides, fn) {
  const saved = {};
  for (const [k, v] of Object.entries(overrides)) {
    saved[k] = process.env[k];
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  const restore = () => {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  };
  try {
    const out = fn();
    if (out && typeof out.then === "function") {
      return out.finally(restore);
    }
    restore();
    return out;
  } catch (err) {
    restore();
    throw err;
  }
}

function makeRpcRequest(body, { url = "https://app.streamy.rocks/api/solana/rpc", headers = {} } = {}) {
  const serialized = typeof body === "string" ? body : JSON.stringify(body);
  return new Request(url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...headers,
    },
    body: serialized,
  });
}

test("proxy rejects cross-origin unauthenticated requests and allows same-origin or valid session", async () => {
  const store = createMemorySlidingWindowStore();
  const mockFetch = async () =>
    new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: 123456 }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });

  // No origin and no session -> 403
  const noOriginRes = await handleSolanaRpcRequest(
    makeRpcRequest({ jsonrpc: "2.0", id: 1, method: "getSlot", params: [] }),
    { getSession: async () => null, fetchImpl: mockFetch, rateLimitStore: store, useUpstash: false },
  );
  assert.equal(noOriginRes.status, 403);

  // Evil cross-origin -> 403
  const crossOriginRes = await handleSolanaRpcRequest(
    makeRpcRequest(
      { jsonrpc: "2.0", id: 1, method: "getSlot", params: [] },
      { headers: { origin: "https://evil.example.com" } },
    ),
    { getSession: async () => null, fetchImpl: mockFetch, rateLimitStore: store, useUpstash: false },
  );
  assert.equal(crossOriginRes.status, 403);

  // Verified same-origin -> 200
  const sameOriginRes = await handleSolanaRpcRequest(
    makeRpcRequest(
      { jsonrpc: "2.0", id: 1, method: "getSlot", params: [] },
      { headers: { origin: "https://app.streamy.rocks" } },
    ),
    { getSession: async () => null, fetchImpl: mockFetch, rateLimitStore: store, useUpstash: false },
  );
  assert.equal(sameOriginRes.status, 200);
  const sameJson = await sameOriginRes.json();
  assert.equal(sameJson.result, 123456);

  // Valid session without Origin -> 200
  const sessionRes = await handleSolanaRpcRequest(
    makeRpcRequest({ jsonrpc: "2.0", id: 2, method: "getSlot", params: [] }),
    {
      getSession: async () => ({ userId: "usr_1", privyUserId: "did:privy:abc" }),
      fetchImpl: mockFetch,
      rateLimitStore: store,
      useUpstash: false,
    },
  );
  assert.equal(sessionRes.status, 200);
});

test("proxy enforces 32 KB body cap, batch limit, and method allowlist", async () => {
  const store = createMemorySlidingWindowStore();
  const mockFetch = async () =>
    new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: { value: [] } }), { status: 200 });

  // Oversized body > 32KB -> 413
  const hugeBody = JSON.stringify({
    jsonrpc: "2.0",
    id: 1,
    method: "sendTransaction",
    params: ["A".repeat(MAX_RPC_BODY_BYTES + 100)],
  });
  const oversizeRes = await handleSolanaRpcRequest(
    makeRpcRequest(hugeBody, { headers: { origin: "https://app.streamy.rocks" } }),
    { getSession: async () => null, fetchImpl: mockFetch, rateLimitStore: store, useUpstash: false },
  );
  assert.equal(oversizeRes.status, 413);

  // Disallowed RPC method -> 403
  const disallowedRes = await handleSolanaRpcRequest(
    makeRpcRequest(
      { jsonrpc: "2.0", id: 7, method: "getProgramAccounts", params: [] },
      { headers: { origin: "https://app.streamy.rocks" } },
    ),
    { getSession: async () => null, fetchImpl: mockFetch, rateLimitStore: store, useUpstash: false },
  );
  assert.equal(disallowedRes.status, 403);
  const disallowedJson = await disallowedRes.json();
  assert.equal(disallowedJson.error.code, -32601);

  // Oversized batch (> 3) -> 400
  const batchRes = await handleSolanaRpcRequest(
    makeRpcRequest(
      [
        { jsonrpc: "2.0", id: 1, method: "getSlot" },
        { jsonrpc: "2.0", id: 2, method: "getSlot" },
        { jsonrpc: "2.0", id: 3, method: "getSlot" },
        { jsonrpc: "2.0", id: 4, method: "getSlot" },
      ],
      { headers: { origin: "https://app.streamy.rocks" } },
    ),
    { getSession: async () => null, fetchImpl: mockFetch, rateLimitStore: store, useUpstash: false },
  );
  assert.equal(batchRes.status, 400);

  // Verify every required method is in the allowlist
  for (const method of [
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
  ]) {
    assert.equal(ALLOWED_SOLANA_RPC_METHODS.has(method), true, `missing allowed method: ${method}`);
  }
});

test("proxy enforces rate limit after 60 unauthenticated same-origin requests", async () => {
  const store = createMemorySlidingWindowStore();
  const mockFetch = async () =>
    new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: 1 }), { status: 200 });

  let res;
  for (let i = 0; i < 61; i++) {
    res = await handleSolanaRpcRequest(
      makeRpcRequest(
        { jsonrpc: "2.0", id: i, method: "getSlot" },
        { headers: { origin: "https://app.streamy.rocks", "x-real-ip": "198.51.100.42" } },
      ),
      { getSession: async () => null, fetchImpl: mockFetch, rateLimitStore: store, useUpstash: false },
    );
  }
  assert.equal(res.status, 429);
  assert.ok(res.headers.get("retry-after"));
});

test("proxy prioritizes server-side Helius SOLANA_RPC_URL, falls back cleanly, and never leaks API keys", async () => {
  const secretKey = "helius-super-secret-987654";
  const heliusUrl = `https://mainnet.helius-rpc.com/?api-key=${secretKey}`;

  await withEnv(
    {
      SOLANA_RPC_URL: heliusUrl,
      SOLANA_DEVNET_RPC_URL: undefined,
      SOLANA_CLUSTER: "mainnet-beta",
    },
    async () => {
      const candidates = getUpstreamRpcCandidates("mainnet-beta");
      assert.equal(candidates[0], heliusUrl);
      assert.equal(candidates[1], "https://api.mainnet-beta.solana.com");

      // Devnet request should not send mainnet Helius key
      const devCandidates = getUpstreamRpcCandidates("devnet");
      assert.equal(devCandidates[0], "https://api.devnet.solana.com");

      // Case 1: Helius returns 429 with secret in raw body -> retries public fallback -> returns 200
      const calledUrls = [];
      const store1 = createMemorySlidingWindowStore();
      const res1 = await handleSolanaRpcRequest(
        makeRpcRequest(
          { jsonrpc: "2.0", id: 11, method: "getTokenAccountsByOwner", params: [] },
          {
            url: "https://app.streamy.rocks/api/solana/rpc?network=mainnet-beta",
            headers: { origin: "https://app.streamy.rocks" },
          },
        ),
        {
          getSession: async () => null,
          rateLimitStore: store1,
          useUpstash: false,
          fetchImpl: async (url) => {
            calledUrls.push(url);
            if (url === heliusUrl) {
              return new Response(`429 rate limited for ${heliusUrl}`, { status: 429 });
            }
            return new Response(
              JSON.stringify({ jsonrpc: "2.0", id: 11, result: { value: [] } }),
              { status: 200 },
            );
          },
        },
      );
      assert.equal(res1.status, 200);
      assert.equal(calledUrls[0], heliusUrl);
      assert.equal(calledUrls[1], "https://api.mainnet-beta.solana.com");

      // Case 2: All upstreams fail with raw secret in error -> sanitized error never leaks key
      const store2 = createMemorySlidingWindowStore();
      const res2 = await handleSolanaRpcRequest(
        makeRpcRequest(
          { jsonrpc: "2.0", id: 12, method: "getBalance", params: [] },
          {
            url: "https://app.streamy.rocks/api/solana/rpc?network=mainnet-beta",
            headers: { origin: "https://app.streamy.rocks" },
          },
        ),
        {
          getSession: async () => null,
          rateLimitStore: store2,
          useUpstash: false,
          fetchImpl: async () =>
            new Response(`Forbidden for ${heliusUrl}`, { status: 403 }),
        },
      );
      assert.equal(res2.status, 403);
      const body2 = await res2.text();
      assert.equal(body2.includes(secretKey), false);
      assert.equal(body2.includes("helius-rpc.com"), false);

      // Case 3: Upstream 200 JSON-RPC error reflecting secret -> redacted
      const store3 = createMemorySlidingWindowStore();
      const res3 = await handleSolanaRpcRequest(
        makeRpcRequest(
          { jsonrpc: "2.0", id: 13, method: "getBalance", params: [] },
          {
            url: "https://app.streamy.rocks/api/solana/rpc?network=mainnet-beta",
            headers: { origin: "https://app.streamy.rocks" },
          },
        ),
        {
          getSession: async () => null,
          rateLimitStore: store3,
          useUpstash: false,
          fetchImpl: async () =>
            new Response(
              JSON.stringify({
                jsonrpc: "2.0",
                id: 13,
                error: { code: -32000, message: `Upstream error at ${heliusUrl}` },
              }),
              { status: 200 },
            ),
        },
      );
      assert.equal(res3.status, 200);
      const body3 = await res3.text();
      assert.equal(body3.includes(secretKey), false);
      assert.equal(redactRpcSecrets(`fail ${heliusUrl}`).includes(secretKey), false);
    },
  );
});

test("browser claims route through /api/solana/rpc instead of direct api.mainnet-beta.solana.com", () => {
  assert.equal(SOLANA_RPC_PROXY_PATH, "/api/solana/rpc");
  assert.equal(getBrowserSolanaRpcUrl("mainnet-beta"), "/api/solana/rpc?network=mainnet-beta");
  assert.equal(getBrowserSolanaRpcUrl("devnet"), "/api/solana/rpc?network=devnet");

  const panelPath = path.resolve(process.cwd(), "components", "SplitterClaimPanel.jsx");
  const source = fs.readFileSync(panelPath, "utf8");
  assert.match(source, /getBrowserSolanaRpcUrl\(solanaNetwork\)/);
  assert.equal(source.includes("api.mainnet-beta.solana.com"), false);
});
