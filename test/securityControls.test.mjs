import test from "node:test";
import assert from "node:assert/strict";
import {
  SESSION_TTL_SECONDS,
  getSessionSecret,
  signSessionToken,
  verifySessionToken,
} from "../lib/auth/sessionToken.js";
import {
  getPrivyClient,
  isDemoLoginEnabled,
  isStrictPrivyRequired,
  resetPrivyClientCache,
} from "../lib/auth/privy.js";
import { isStreamyAdmin } from "../lib/auth/admin.js";
import {
  buildServiceAuthHeaders,
  signServiceJwt,
  verifyServiceJwt,
} from "../lib/auth/serviceJwt.js";
import {
  createPayoutRequest,
  ensureUserAndChannel,
  getChannelAvailableBalanceMicros,
  recordAdEvent,
  settleChannelRevenue,
  updatePayoutStatus,
} from "../lib/db/repositories.js";
import {
  ALLOWED_VIDEO_CONTENT_TYPES,
  buildBlobClientTokenOptions,
} from "../lib/video/upload.js";
import { isSafeMediaUrl, isSafePublicHttpsUrl } from "../lib/security/url.js";
import { getPlaybackSrc } from "../lib/video/playback.js";
import { getClientIp, hashClientIp } from "../lib/rateLimit.js";
import {
  CANONICAL_PANORAMA_API_BASE_URL,
  getPanoramaIngestionSecret,
  getPanoramaPublisherId,
} from "../lib/config/panorama.js";
import { signPublisherPayload } from "../lib/ads/panorama.js";
import nextConfig from "../next.config.mjs";

function withEnv(overrides, fn) {
  const saved = {};
  for (const [k, v] of Object.entries(overrides)) {
    saved[k] = process.env[k];
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  try {
    return fn();
  } finally {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

test("session crypto enforces >=32-byte secret in production, constant-time verify, and expiration", () => {
  withEnv({ NODE_ENV: "production", SESSION_SECRET: undefined }, () => {
    assert.throws(() => getSessionSecret(), /at least 32 bytes/i);
  });

  withEnv({ NODE_ENV: "production", SESSION_SECRET: "too-short-secret" }, () => {
    assert.throws(() => getSessionSecret(), /at least 32 bytes/i);
  });

  const strongSecret = "a".repeat(48);
  withEnv({ NODE_ENV: "production", SESSION_SECRET: strongSecret }, () => {
    const nowSec = 1_750_000_000;
    const token = signSessionToken(
      { privyUserId: "did:privy:user1", userId: "usr_1", channelId: "chn_1" },
      { nowSec },
    );
    const verified = verifySessionToken(token, { nowSec: nowSec + 60 });
    assert.ok(verified);
    assert.equal(verified.privyUserId, "did:privy:user1");
    assert.equal(verified.iat, nowSec);
    assert.equal(verified.exp, nowSec + SESSION_TTL_SECONDS);

    // Expired token rejected
    const expired = verifySessionToken(token, { nowSec: nowSec + SESSION_TTL_SECONDS + 1 });
    assert.equal(expired, null);

    // Tampered token rejected
    const [raw, sig] = token.split(".");
    const tamperedSig = `${sig.slice(0, -1)}${sig.endsWith("A") ? "B" : "A"}`;
    assert.equal(verifySessionToken(`${raw}.${tamperedSig}`, { nowSec }), null);

    // Malformed tokens rejected cleanly without throwing
    assert.equal(verifySessionToken("not-a-valid-token", { nowSec }), null);
    assert.equal(verifySessionToken("a.b.c", { nowSec }), null);
  });
});

test("privy fail-closed rules, demo login gate, admin demo_ rejection, and singleton client", () => {
  withEnv(
    {
      NODE_ENV: "production",
      NEXT_PUBLIC_PRIVY_APP_ID: undefined,
      REQUIRE_PRIVY_SERVER_VERIFICATION: "false",
      ENABLE_DEMO_LOGIN: "true",
    },
    () => {
      assert.equal(isStrictPrivyRequired(), true);
      assert.equal(isDemoLoginEnabled(), false);
    },
  );

  withEnv(
    {
      NODE_ENV: "development",
      NEXT_PUBLIC_PRIVY_APP_ID: "app_123",
      REQUIRE_PRIVY_SERVER_VERIFICATION: undefined,
      ENABLE_DEMO_LOGIN: "true",
    },
    () => {
      assert.equal(isStrictPrivyRequired(), true);
      assert.equal(isDemoLoginEnabled(), true);
    },
  );

  withEnv(
    {
      NODE_ENV: "development",
      NEXT_PUBLIC_PRIVY_APP_ID: undefined,
      ENABLE_DEMO_LOGIN: "false",
    },
    () => {
      assert.equal(isDemoLoginEnabled(), false);
    },
  );

  withEnv({ STREAMY_ADMIN_PRIVY_USER_IDS: "did:privy:admin1,demo_sneaky" }, () => {
    assert.equal(isStreamyAdmin("did:privy:admin1"), true);
    assert.equal(isStreamyAdmin("demo_sneaky"), false);
    assert.equal(isStreamyAdmin("did:privy:other"), false);
  });

  resetPrivyClientCache();
  withEnv({ NEXT_PUBLIC_PRIVY_APP_ID: "app_cache_1", PRIVY_APP_SECRET: "secret_cache_1" }, () => {
    const c1 = getPrivyClient();
    const c2 = getPrivyClient();
    assert.ok(c1);
    assert.strictEqual(c1, c2);
  });
  resetPrivyClientCache();
});

test("outbound service JWT signs HS256 tokens and prefers Bearer over x-streamy-key", () => {
  const jwtSecret = "super-secret-streamy-service-jwt-key-32b";
  withEnv(
    { STREAMY_SERVICE_JWT_SECRET: jwtSecret, STREAMY_SERVICE_API_KEY: "legacy-key" },
    () => {
      const headers = buildServiceAuthHeaders();
      assert.ok(headers.Authorization?.startsWith("Bearer "));
      assert.equal(headers["x-streamy-key"], undefined);

      const token = headers.Authorization.slice(7);
      const claims = verifyServiceJwt(token, {
        secret: jwtSecret,
        requiredScopes: ["internal:write", "internal:read"],
      });
      assert.ok(claims);
      assert.equal(claims.iss, "streamy-os");
      assert.equal(claims.role, "service");
      assert.equal(claims.exp - claims.iat, 300);

      // Wrong secret fails
      assert.equal(verifyServiceJwt(token, { secret: "wrong-secret" }), null);
      // Expired token fails
      const expiredTok = signServiceJwt({ secret: jwtSecret, nowSec: 1_000, ttlSeconds: 60 });
      assert.equal(verifyServiceJwt(expiredTok, { secret: jwtSecret, nowSec: 2_000 }), null);
    },
  );

  withEnv(
    {
      STREAMY_SERVICE_JWT_SECRET: undefined,
      SERVICE_JWT_SECRET: undefined,
      STREAMY_SERVICE_API_KEY: "legacy-dev-key",
    },
    () => {
      const headers = buildServiceAuthHeaders();
      assert.deepEqual(headers, { "x-streamy-key": "legacy-dev-key" });
    },
  );
});

test("double-settlement replay is prevented, override 0 works, and payouts enforce balance & state transitions", async () => {
  await withEnv({ DATABASE_URL: undefined }, async () => {
    const { channel } = await ensureUserAndChannel({
      privyUserId: `did:privy:settle_${Date.now()}`,
      email: "creator@streamy.rocks",
    });

    await recordAdEvent({
      videoId: "vid_1",
      channelId: channel.id,
      eventType: "impression",
      revenueMicros: 1_000_000,
      idempotencyKey: `idem_1_${Date.now()}`,
    });

    const first = await settleChannelRevenue(channel.id);
    assert.equal(first.grossMicros, 1_000_000);
    assert.equal(first.creatorShareMicros, 200_000);

    // Second settlement of same events MUST yield 0 (no double-settlement replay)
    const replay = await settleChannelRevenue(channel.id);
    assert.equal(replay.grossMicros, 0);
    assert.equal(replay.creatorShareMicros, 0);

    // Unsettled event + overrideGrossMicros: 0 MUST write 0 (nullish check, not falsy fallback)
    await recordAdEvent({
      videoId: "vid_2",
      channelId: channel.id,
      eventType: "complete",
      revenueMicros: 500_000,
      idempotencyKey: `idem_2_${Date.now()}`,
    });
    const zeroOverride = await settleChannelRevenue(channel.id, {
      source: "panorama-batch",
      overrideGrossMicros: 0,
    });
    assert.equal(zeroOverride.grossMicros, 0);
    assert.equal(zeroOverride.status, "reconciled");

    // Balance is 200_000 creator share
    assert.equal(await getChannelAvailableBalanceMicros(channel.id), 200_000);

    // Overdraw payout rejected
    await assert.rejects(
      () =>
        createPayoutRequest({
          channelId: channel.id,
          amountMicros: 250_000,
          destination: "wallet_1",
        }),
      (err) => err.code === "INSUFFICIENT_BALANCE",
    );

    // Valid payout succeeds & reserves balance
    const p1 = await createPayoutRequest({
      channelId: channel.id,
      amountMicros: 150_000,
      destination: "wallet_1",
    });
    assert.equal(p1.status, "pending");
    assert.equal(await getChannelAvailableBalanceMicros(channel.id), 50_000);

    // Second overdraw against remaining 50_000 rejected
    await assert.rejects(
      () =>
        createPayoutRequest({
          channelId: channel.id,
          amountMicros: 60_000,
          destination: "wallet_1",
        }),
      (err) => err.code === "INSUFFICIENT_BALANCE",
    );

    // Strict pending -> paid transition
    const paid = await updatePayoutStatus({
      payoutId: p1.id,
      status: "paid",
      externalRef: "tx_abc",
    });
    assert.equal(paid.status, "paid");

    // Paid -> failed transition MUST fail
    await assert.rejects(
      () =>
        updatePayoutStatus({
          payoutId: p1.id,
          status: "failed",
          externalRef: "",
        }),
      (err) => err.code === "INVALID_STATE_TRANSITION",
    );
  });
});

test("Vercel Blob client upload token enforces size cap, video MIME allowlist, and no overwrite", () => {
  const opts = buildBlobClientTokenOptions({
    token: "vercel_blob_rw_test",
    storageKey: "streamy/chn_1/123_clip.mp4",
  });
  assert.equal(opts.allowOverwrite, false);
  assert.ok(opts.maximumSizeInBytes > 0 && opts.maximumSizeInBytes <= 2048 * 1024 * 1024);
  assert.deepEqual(opts.allowedContentTypes, ALLOWED_VIDEO_CONTENT_TYPES);
  assert.equal(opts.allowedContentTypes.includes("text/html"), false);
  assert.equal(opts.allowedContentTypes.includes("image/svg+xml"), false);
});

test("URL/SSRF validation blocks local, private, metadata, and non-HTTPS URLs; playback rejects raw keys", () => {
  assert.equal(
    isSafePublicHttpsUrl("https://abc.public.blob.vercel-storage.com/streamy/clip.mp4"),
    true,
  );
  assert.equal(isSafePublicHttpsUrl("http://cdn.streamy.rocks/video.mp4"), false);
  assert.equal(isSafePublicHttpsUrl("file:///etc/passwd"), false);
  assert.equal(isSafePublicHttpsUrl("javascript:alert(1)"), false);
  assert.equal(isSafePublicHttpsUrl("https://localhost/video.mp4"), false);
  assert.equal(isSafePublicHttpsUrl("https://127.0.0.1/video.mp4"), false);
  assert.equal(isSafePublicHttpsUrl("https://169.254.169.254/latest/meta-data/"), false);
  assert.equal(isSafePublicHttpsUrl("https://10.0.0.5/internal.mp4"), false);
  assert.equal(isSafePublicHttpsUrl("https://192.168.1.10/lan.mp4"), false);
  assert.equal(isSafePublicHttpsUrl("https://172.16.0.1/internal.mp4"), false);
  assert.equal(isSafePublicHttpsUrl("https://[::1]/loopback.mp4"), false);
  assert.equal(isSafePublicHttpsUrl("https://[::ffff:127.0.0.1]/loopback.mp4"), false);
  assert.equal(isSafePublicHttpsUrl("https://user:pass@cdn.streamy.rocks/v.mp4"), false);

  assert.equal(getPlaybackSrc({ storage_key: "streamy/chn_1/local_only.mp4" }), "");
  assert.equal(getPlaybackSrc({ blob_url: "javascript:alert(1)" }), "");
  assert.equal(
    getPlaybackSrc({ blob_url: "https://abc.public.blob.vercel-storage.com/v.mp4" }),
    "https://abc.public.blob.vercel-storage.com/v.mp4",
  );

  withEnv({ STREAMY_ALLOWED_MEDIA_HOSTS: ".public.blob.vercel-storage.com" }, () => {
    assert.equal(
      isSafeMediaUrl("https://xyz.public.blob.vercel-storage.com/clip.mp4"),
      true,
    );
    assert.equal(isSafeMediaUrl("https://evil.example.com/clip.mp4"), false);
  });
});

test("rate limit prefers x-vercel-forwarded-for and hashes IPs via HMAC-SHA256", () => {
  const req = new Request("https://streamy.rocks/api/ad-events", {
    headers: {
      "x-vercel-forwarded-for": "198.51.100.25",
      "x-forwarded-for": "1.2.3.4",
    },
  });
  assert.equal(getClientIp(req), "198.51.100.25");

  const hashed = hashClientIp("198.51.100.25");
  assert.match(hashed, /^[0-9a-f]{64}$/);
  assert.notEqual(hashed, "198.51.100.25");
});

test("Panorama config & signing use canonical URL, pub_streamy, dedicated secret, and 64-hex HMAC-SHA256", () => {
  assert.equal(
    CANONICAL_PANORAMA_API_BASE_URL,
    "https://panorama-market-api-production.up.railway.app",
  );

  withEnv({ PANORAMA_PUBLISHER_ID: undefined }, () => {
    assert.equal(getPanoramaPublisherId(), "pub_streamy");
  });

  // PANORAMA_API_KEY must NOT be used as ingestion HMAC signing secret
  withEnv(
    {
      PANORAMA_API_KEY: "display-bearer-only",
      PANORAMA_PUBLISHER_SECRET: undefined,
      PANORAMA_INGESTION_SECRET: undefined,
      INGESTION_SIGNING_SECRET: undefined,
    },
    () => {
      assert.equal(getPanoramaIngestionSecret(), "");
      assert.equal(signPublisherPayload({ eventId: "evt_1" }), null);
    },
  );

  withEnv({ PANORAMA_PUBLISHER_SECRET: "pub-signing-secret" }, () => {
    const sig = signPublisherPayload({ b: 2, a: 1 });
    assert.match(sig, /^[0-9a-f]{64}$/);
    // Canonical key ordering yields identical signature
    assert.equal(sig, signPublisherPayload({ a: 1, b: 2 }));
  });
});

test("next.config.mjs sends Strict-Transport-Security and Content-Security-Policy headers", async () => {
  const rules = await nextConfig.headers();
  const rootRule = rules.find((r) => r.source === "/:path*");
  assert.ok(rootRule);
  const headerMap = new Map(rootRule.headers.map((h) => [h.key, h.value]));
  assert.match(headerMap.get("Strict-Transport-Security") || "", /max-age=63072000/);
  const csp = headerMap.get("Content-Security-Policy") || "";
  assert.match(csp, /default-src 'self'/);
  assert.match(csp, /frame-ancestors 'none'/);
  assert.match(csp, /https:\/\/auth\.privy\.io/);
  assert.match(csp, /https:\/\/www\.commentprotocol\.com/);
});
