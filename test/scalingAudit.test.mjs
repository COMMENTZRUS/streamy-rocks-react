import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  DEFAULT_PG_CONNECT_TIMEOUT_MS,
  DEFAULT_PG_IDLE_TIMEOUT_MS,
  DEFAULT_PG_POOL_MAX,
  buildPoolConfig,
  isDirectNeonUrl,
  runMigrations,
} from "../lib/db/client.js";
import { schemaSql } from "../lib/db/schema.js";
import {
  SETTLEMENT_BATCH_LIMIT,
  enqueueDeviceCast,
  ensureUserAndChannel,
  getSplitterDestination,
  listDeviceCastQueue,
  listPairedDevices,
  recordAdEvent,
  resolveSettlementBatchLimit,
  settleChannelRevenue,
  upsertPairedDevice,
  upsertSplitterDestination,
  userOwnsPairedDevice,
} from "../lib/db/repositories.js";
import {
  DEFAULT_PANORAMA_FETCH_TIMEOUT_MS,
  PanoramaAdProvider,
  getPanoramaFetchTimeoutMs,
  schedulePanoramaForward,
} from "../lib/ads/panorama.js";
import {
  buildBunnyHlsUrl,
  buildCloudflareStreamHlsUrl,
  buildR2PublicUrl,
  createBunnyStreamUpload,
  createCloudflareStreamUpload,
  resolveVideoUploadProvider,
} from "../lib/video/upload.js";
import { getPlaybackSrc, isHlsUrl, resolvePlaybackSource } from "../lib/video/playback.js";
import {
  DEFAULT_EVM_RPC_URLS,
  getEvmChainConfig,
  getEvmRpcUrl,
} from "../lib/revenue/splitter.js";
import nextConfig from "../next.config.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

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

test("multi-instance paired devices, cast queue (Upstash/Postgres/memory), and splitter destinations persist without globalThis Maps", async () => {
  // Confirm none of the 3 routes retain globalThis in-memory Maps
  for (const rel of [
    "app/api/devices/activate/route.js",
    "app/api/devices/cast/route.js",
    "app/api/revenue/splitter/route.js",
  ]) {
    const src = fs.readFileSync(path.join(ROOT, rel), "utf8");
    assert.equal(src.includes("globalThis.__streamy"), false, `${rel} must not use globalThis state`);
  }

  // 1. In-memory fallback when DATABASE_URL is unset
  await withEnv(
    {
      DATABASE_URL: undefined,
      UPSTASH_REDIS_REST_URL: undefined,
      UPSTASH_REDIS_REST_TOKEN: undefined,
    },
    async () => {
      const uid = `usr_scale_${Date.now()}`;
      const dev = await upsertPairedDevice({
        ownerUserId: uid,
        deviceId: "stick-abc123",
        deviceName: "Living Room TV",
      });
      assert.equal(dev.deviceId, "stick-abc123");
      assert.equal(await userOwnsPairedDevice(uid, "stick-abc123"), true);
      assert.equal(await userOwnsPairedDevice(uid, "stick-other"), false);
      const list = await listPairedDevices(uid);
      assert.equal(list.length, 1);
      assert.equal(list[0].deviceName, "Living Room TV");

      const cast = await enqueueDeviceCast({
        deviceId: "stick-abc123",
        ownerUserId: uid,
        videoId: "vid_hls_1",
        title: "Demo Stream",
        uri: "https://vz-demo.b-cdn.net/abc/playlist.m3u8",
      });
      assert.equal(cast.backend, "memory");
      const queue = await listDeviceCastQueue("stick-abc123");
      assert.equal(queue.length, 1);
      assert.equal(queue[0].videoId, "vid_hls_1");

      const cid = `chn_split_${Date.now()}`;
      await upsertSplitterDestination({
        channelId: cid,
        chainFamily: "evm",
        network: "base",
        destinationType: "splitter",
        address: "0x1111111111111111111111111111111111111111",
        chainId: 8453,
        tokenAddress: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
        collaborators: [
          { shareholder: "0x2222222222222222222222222222222222222222", shares: 5000 },
        ],
      });
      const fetched = await getSplitterDestination(cid);
      assert.equal(fetched.chainFamily, "evm");
      assert.equal(fetched.chainId, 8453);
      assert.equal(fetched.collaborators.length, 1);
    },
  );

  // 2. Upstash Redis cast queue path
  const redisLists = new Map();
  let expireCalls = 0;
  let ltrimCalls = 0;
  const mockRedis = {
    async lpush(key, val) {
      const arr = redisLists.get(key) || [];
      arr.unshift(val);
      redisLists.set(key, arr);
      return arr.length;
    },
    async ltrim(key, start, end) {
      ltrimCalls += 1;
      const arr = redisLists.get(key) || [];
      redisLists.set(key, arr.slice(start, end + 1));
      return "OK";
    },
    async expire() {
      expireCalls += 1;
      return 1;
    },
    async lrange(key, start, end) {
      const arr = redisLists.get(key) || [];
      return arr.slice(start, end + 1);
    },
  };

  const redisCast = await enqueueDeviceCast(
    {
      deviceId: "stick-redis-1",
      ownerUserId: "usr_redis",
      videoId: "vid_r1",
      title: "Redis Cast",
      uri: "https://vz-demo.b-cdn.net/r1/playlist.m3u8",
    },
    { redisClient: mockRedis, useDatabase: false },
  );
  assert.equal(redisCast.backend, "upstash");
  assert.equal(ltrimCalls, 1);
  assert.equal(expireCalls, 1);
  const redisQueue = await listDeviceCastQueue("stick-redis-1", {
    redisClient: mockRedis,
    useDatabase: false,
  });
  assert.equal(redisQueue.length, 1);
  assert.equal(redisQueue[0].backend, "upstash");
  assert.equal(redisQueue[0].videoId, "vid_r1");

  // 3. Postgres SQL persistence path (paired_devices, device_cast_queue, splitter_destinations)
  const queries = [];
  const mockSql = async (query, params) => {
    queries.push({ query: query.toLowerCase(), params });
    if (query.toLowerCase().includes("insert into paired_devices")) {
      return {
        rows: [
          {
            id: params[0],
            owner_user_id: params[1],
            device_id: params[2],
            device_name: params[3],
            status: params[4],
            paired_at: params[5],
          },
        ],
      };
    }
    if (query.toLowerCase().includes("from paired_devices")) {
      return { rows: [{ "?column?": 1 }] };
    }
    if (query.toLowerCase().includes("insert into device_cast_queue")) {
      return {
        rows: [
          {
            id: params[0],
            device_id: params[1],
            owner_user_id: params[2],
            video_id: params[3],
            title: params[4],
            uri: params[5],
            caption_uri: params[6],
            start_position_ms: params[7],
            status: "queued",
            queued_at: params[8],
          },
        ],
      };
    }
    if (query.toLowerCase().includes("insert into splitter_destinations")) {
      return {
        rows: [
          {
            channel_id: params[0],
            chain_family: params[1],
            network: params[2],
            asset: params[3],
            destination_type: params[4],
            address: params[5],
            chain_id: params[6],
            token_address: params[7],
            panorama_split_pool_id: params[8],
            splitter_program_id: params[9],
            collaborators: JSON.parse(params[10]),
            updated_at: params[11],
          },
        ],
      };
    }
    return { rows: [] };
  };

  const pgDev = await upsertPairedDevice(
    { ownerUserId: "usr_pg", deviceId: "stick-pg", deviceName: "PG TV" },
    { useDatabase: true, sqlImpl: mockSql },
  );
  assert.equal(pgDev.deviceId, "stick-pg");
  assert.equal(
    await userOwnsPairedDevice("usr_pg", "stick-pg", { useDatabase: true, sqlImpl: mockSql }),
    true,
  );

  const pgCast = await enqueueDeviceCast(
    {
      deviceId: "stick-pg",
      ownerUserId: "usr_pg",
      videoId: "vid_pg",
      title: "PG Cast",
      uri: "https://vz-demo.b-cdn.net/pg/playlist.m3u8",
    },
    { useRedis: false, useDatabase: true, sqlImpl: mockSql },
  );
  assert.equal(pgCast.backend, "postgres");

  const pgSplit = await upsertSplitterDestination(
    {
      channelId: "chn_pg",
      chainFamily: "solana",
      network: "mainnet-beta",
      destinationType: "splitter",
      address: "9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin",
    },
    { useDatabase: true, sqlImpl: mockSql },
  );
  assert.equal(pgSplit.channelId, "chn_pg");
  assert.ok(queries.some((q) => q.query.includes("paired_devices")));
  assert.ok(queries.some((q) => q.query.includes("device_cast_queue")));
  assert.ok(queries.some((q) => q.query.includes("splitter_destinations")));
});

test("Postgres pool config enforces serverless max<=3, timeouts, Neon -pooler detection, and no DDL on request path", () => {
  const defaultCfg = buildPoolConfig({ DATABASE_URL: "postgres://u:p@ep-cool-pooler.us-east-2.aws.neon.tech/neondb" });
  assert.equal(defaultCfg.max, DEFAULT_PG_POOL_MAX);
  assert.ok(defaultCfg.max <= 3);
  assert.equal(defaultCfg.idleTimeoutMillis, DEFAULT_PG_IDLE_TIMEOUT_MS);
  assert.equal(defaultCfg.connectionTimeoutMillis, DEFAULT_PG_CONNECT_TIMEOUT_MS);
  assert.equal(defaultCfg.allowExitOnIdle, true);

  // Explicit PG_POOL_MAX=2 respected; excessive PG_POOL_MAX=50 safely clamped to 3
  assert.equal(buildPoolConfig({ DATABASE_URL: "postgres://x", PG_POOL_MAX: "2" }).max, 2);
  assert.equal(buildPoolConfig({ DATABASE_URL: "postgres://x", PG_POOL_MAX: "50" }).max, 3);
  assert.equal(
    buildPoolConfig({
      DATABASE_URL: "postgres://x",
      PG_IDLE_TIMEOUT_MS: "8000",
      PG_CONNECT_TIMEOUT_MS: "3500",
    }).idleTimeoutMillis,
    8000,
  );
  assert.equal(
    buildPoolConfig({
      DATABASE_URL: "postgres://x",
      PG_CONNECT_TIMEOUT_MS: "3500",
    }).connectionTimeoutMillis,
    3500,
  );

  // Direct vs pooled Neon detection
  assert.equal(isDirectNeonUrl("postgres://u:p@ep-abc-123.us-east-2.aws.neon.tech/neondb"), true);
  assert.equal(
    isDirectNeonUrl("postgres://u:p@ep-abc-123-pooler.us-east-2.aws.neon.tech/neondb"),
    false,
  );
  assert.equal(isDirectNeonUrl("postgres://u:p@db.example.com:5432/streamy"), false);

  // Hot-path client.js must NOT call ensureSchema or run DDL in sql()/withTransaction()
  const clientSrc = fs.readFileSync(path.join(ROOT, "lib/db/client.js"), "utf8");
  assert.equal(clientSrc.includes("ensureSchema"), false);
  assert.equal(typeof runMigrations, "function");

  // package.json must expose db:migrate & scripts/migrate.mjs must exist
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
  assert.equal(pkg.scripts["db:migrate"], "node scripts/migrate.mjs");
  assert.equal(fs.existsSync(path.join(ROOT, "scripts/migrate.mjs")), true);
});

test("schemaSql includes all required indexes and new multi-instance tables", () => {
  const lower = schemaSql.toLowerCase();
  const requiredSnippets = [
    "on channels(owner_user_id)",
    "on videos(channel_id)",
    "on revenue_ledger(channel_id)",
    "on payouts(channel_id)",
    "on ad_events(created_at desc)",
    "on ad_events(channel_id, settled_at)",
    "create table if not exists paired_devices",
    "create table if not exists device_cast_queue",
    "create table if not exists splitter_destinations",
  ];
  for (const snippet of requiredSnippets) {
    assert.ok(lower.includes(snippet), `schemaSql missing required DDL/index: ${snippet}`);
  }
});

test("settleChannelRevenue batches unsettled ad_events with LIMIT 1000 + FOR UPDATE SKIP LOCKED and returns hasMore/batchSize", async () => {
  assert.equal(SETTLEMENT_BATCH_LIMIT, 1000);
  assert.equal(resolveSettlementBatchLimit(undefined), 1000);
  assert.equal(resolveSettlementBatchLimit(5000), 1000);
  assert.equal(resolveSettlementBatchLimit(250), 250);

  // 1. Postgres path SQL verification (LIMIT $2 + FOR UPDATE SKIP LOCKED + hasMore)
  const executed = [];
  const fakeClient = {
    async query(sqlText, params) {
      executed.push({ sqlText: sqlText.toLowerCase(), params });
      if (sqlText.toLowerCase().includes("from ad_events") && sqlText.toLowerCase().includes("skip locked")) {
        return {
          rows: [
            { id: "ade_1", revenue_micros: "400000" },
            { id: "ade_2", revenue_micros: "600000" },
          ],
        };
      }
      if (sqlText.toLowerCase().includes("as has_more")) {
        return { rows: [{ has_more: true }] };
      }
      if (sqlText.toLowerCase().includes("select * from revenue_ledger")) {
        return {
          rows: [
            {
              id: params[0],
              channel_id: "chn_pg_batch",
              period_start: new Date().toISOString(),
              period_end: new Date().toISOString(),
              gross_micros: 1_000_000,
              creator_share_micros: 200_000,
              platform_share_micros: 800_000,
              status: "pending",
            },
          ],
        };
      }
      return { rows: [] };
    },
  };

  const pgSettled = await settleChannelRevenue("chn_pg_batch", {
    useDatabase: true,
    batchLimit: 2,
    withTransactionImpl: async (fn) => fn(fakeClient),
  });
  assert.equal(pgSettled.grossMicros, 1_000_000);
  assert.equal(pgSettled.batchSize, 2);
  assert.equal(pgSettled.hasMore, true);
  const lockQuery = executed.find((q) => q.sqlText.includes("for update skip locked"));
  assert.ok(lockQuery, "must use FOR UPDATE SKIP LOCKED");
  assert.ok(lockQuery.sqlText.includes("limit $2"), "must apply LIMIT $2");
  assert.equal(lockQuery.params[1], 2);

  // 2. In-memory multi-batch pagination verification
  await withEnv({ DATABASE_URL: undefined }, async () => {
    const { channel } = await ensureUserAndChannel({
      privyUserId: `did:privy:batch_${Date.now()}`,
      email: "batch@streamy.rocks",
    });
    for (let i = 0; i < 5; i += 1) {
      await recordAdEvent({
        videoId: `vid_b_${i}`,
        channelId: channel.id,
        eventType: "impression",
        revenueMicros: 100_000,
        idempotencyKey: `idem_batch_${channel.id}_${i}`,
      });
    }

    const b1 = await settleChannelRevenue(channel.id, { batchLimit: 2 });
    assert.equal(b1.batchSize, 2);
    assert.equal(b1.hasMore, true);
    assert.equal(b1.grossMicros, 200_000);

    const b2 = await settleChannelRevenue(channel.id, { batchLimit: 2 });
    assert.equal(b2.batchSize, 2);
    assert.equal(b2.hasMore, true);
    assert.equal(b2.grossMicros, 200_000);

    const b3 = await settleChannelRevenue(channel.id, { batchLimit: 2 });
    assert.equal(b3.batchSize, 1);
    assert.equal(b3.hasMore, false);
    assert.equal(b3.grossMicros, 100_000);

    const b4 = await settleChannelRevenue(channel.id, { batchLimit: 2 });
    assert.equal(b4.batchSize, 0);
    assert.equal(b4.hasMore, false);
    assert.equal(b4.grossMicros, 0);
  });
});

test("Panorama fetch calls enforce AbortSignal.timeout(4000) and ad-event forwarding is non-blocking", async () => {
  assert.equal(DEFAULT_PANORAMA_FETCH_TIMEOUT_MS, 4000);
  assert.equal(getPanoramaFetchTimeoutMs({}), 4000);
  assert.equal(getPanoramaFetchTimeoutMs({ PANORAMA_FETCH_TIMEOUT_MS: "2500" }), 2500);

  const capturedSignals = [];
  const origFetch = globalThis.fetch;
  try {
    globalThis.fetch = async (_url, opts = {}) => {
      capturedSignals.push({ method: opts.method, signal: opts.signal });
      return new Response(JSON.stringify({ ok: true, data: {} }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };

    await withEnv(
      {
        PANORAMA_API_BASE_URL: "https://panorama.example.test",
        PANORAMA_PUBLISHER_SECRET: "test-publisher-secret-32-bytes-ok",
      },
      async () => {
        const provider = new PanoramaAdProvider();
        await provider.requestAdSlot({ videoId: "vid_1", channelId: "chn_1" });
        await provider.reportImpression({ videoId: "vid_1", channelId: "chn_1" });
      },
    );
  } finally {
    globalThis.fetch = origFetch;
  }

  assert.ok(capturedSignals.length >= 2);
  for (const call of capturedSignals) {
    assert.ok(call.signal instanceof AbortSignal, `${call.method} must attach an AbortSignal timeout`);
  }

  // Verify schedulePanoramaForward uses afterFn when provided and falls back cleanly outside request context
  let afterScheduled = false;
  let afterExecuted = false;
  const resAfter = schedulePanoramaForward(
    async () => {
      afterExecuted = true;
    },
    {
      afterFn: (cb) => {
        afterScheduled = true;
        cb();
      },
    },
  );
  assert.equal(resAfter.mode, "after");
  assert.equal(afterScheduled, true);
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(afterExecuted, true);

  // Verify non-blocking fallback when afterFn throws (e.g. outside Next.js request context)
  let bgStarted = false;
  let bgFinished = false;
  const t0 = Date.now();
  const resBg = schedulePanoramaForward(
    async () => {
      bgStarted = true;
      await new Promise((r) => setTimeout(r, 40));
      bgFinished = true;
    },
    {
      afterFn: () => {
        throw new Error("after() called outside request scope");
      },
    },
  );
  const elapsed = Date.now() - t0;
  assert.equal(resBg.mode, "background");
  assert.ok(elapsed < 30, "schedulePanoramaForward must return immediately without awaiting slow upstream");
  assert.equal(bgFinished, false);
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(bgStarted, true);
  assert.equal(bgFinished, true);

  // Confirm app/api/ad-events/route.js uses non-blocking after + schedulePanoramaForward
  const routeSrc = fs.readFileSync(path.join(ROOT, "app/api/ad-events/route.js"), "utf8");
  assert.ok(routeSrc.includes("schedulePanoramaForward"));
  assert.ok(routeSrc.includes("after"));
  assert.equal(routeSrc.includes("await provider.reportImpression"), false);
  assert.equal(routeSrc.includes("await provider.reportCompletion"), false);
});

test("video offload resolves Bunny Stream & Cloudflare Stream/R2 HLS ABR before legacy Vercel Blob, and updates CSP", async () => {
  // Provider priority resolution
  assert.equal(
    resolveVideoUploadProvider({
      BUNNY_STREAM_LIBRARY_ID: "12345",
      BUNNY_STREAM_API_KEY: "bunny-key",
      BLOB_READ_WRITE_TOKEN: "blob-token",
    }),
    "bunny-stream",
  );
  assert.equal(
    resolveVideoUploadProvider({
      CLOUDFLARE_ACCOUNT_ID: "acct-1",
      CLOUDFLARE_STREAM_API_TOKEN: "cf-tok",
      BLOB_READ_WRITE_TOKEN: "blob-token",
    }),
    "cloudflare-stream",
  );
  assert.equal(
    resolveVideoUploadProvider({
      CLOUDFLARE_R2_UPLOAD_ENDPOINT: "https://r2-upload.example.com",
      CLOUDFLARE_R2_PUBLIC_BASE_URL: "https://pub-abc.r2.dev",
      BLOB_READ_WRITE_TOKEN: "blob-token",
    }),
    "cloudflare-r2",
  );
  assert.equal(
    resolveVideoUploadProvider({ BLOB_READ_WRITE_TOKEN: "blob-token" }),
    "vercel-blob",
  );
  assert.equal(resolveVideoUploadProvider({}), "mock");

  // URL builders & HLS detection
  assert.equal(
    buildBunnyHlsUrl("guid-1234", "vz-demo123.b-cdn.net"),
    "https://vz-demo123.b-cdn.net/guid-1234/playlist.m3u8",
  );
  assert.equal(
    buildCloudflareStreamHlsUrl("uid-9999", "customer-demo123"),
    "https://customer-demo123.cloudflarestream.com/uid-9999/manifest/video.m3u8",
  );
  assert.equal(
    buildR2PublicUrl("r2/streamy/chn_1/clip.mp4", "https://pub-demo.r2.dev"),
    "https://pub-demo.r2.dev/streamy/chn_1/clip.mp4",
  );
  assert.equal(isHlsUrl("https://vz-demo123.b-cdn.net/guid-1234/playlist.m3u8"), true);
  assert.equal(isHlsUrl("https://pub-demo.r2.dev/clip.mp4"), false);

  // Playback source resolution
  const bunnyPlayback = resolvePlaybackSource(
    { storage_key: "bunny/42/guid-abcd1234" },
    { BUNNY_STREAM_CDN_HOSTNAME: "vz-streamy.b-cdn.net" },
  );
  assert.equal(bunnyPlayback.provider, "bunny-stream");
  assert.equal(bunnyPlayback.isHls, true);
  assert.equal(bunnyPlayback.mimeType, "application/x-mpegURL");
  assert.equal(bunnyPlayback.src, "https://vz-streamy.b-cdn.net/guid-abcd1234/playlist.m3u8");

  const cfPlayback = resolvePlaybackSource(
    { storage_key: "cf-stream/cfuid123456" },
    { CLOUDFLARE_STREAM_CUSTOMER_SUBDOMAIN: "customer-xyz" },
  );
  assert.equal(cfPlayback.provider, "cloudflare-stream");
  assert.equal(cfPlayback.isHls, true);
  assert.equal(
    cfPlayback.src,
    "https://customer-xyz.cloudflarestream.com/cfuid123456/manifest/video.m3u8",
  );

  const r2Playback = resolvePlaybackSource(
    { storage_key: "r2/streamy/chn_1/demo.mp4" },
    { CLOUDFLARE_R2_PUBLIC_BASE_URL: "https://pub-123.r2.dev" },
  );
  assert.equal(r2Playback.provider, "cloudflare-r2");
  assert.equal(r2Playback.isHls, false);
  assert.equal(r2Playback.src, "https://pub-123.r2.dev/streamy/chn_1/demo.mp4");

  // Legacy Blob fallback still works
  assert.equal(
    getPlaybackSrc({ blob_url: "https://abc.public.blob.vercel-storage.com/legacy.mp4" }, {}),
    "https://abc.public.blob.vercel-storage.com/legacy.mp4",
  );

  // Bunny & Cloudflare upload signing helpers (with mocked fetch)
  const bunnyUpload = await createBunnyStreamUpload({
    title: "My Episode",
    libraryId: "99",
    apiKey: "super-secret-bunny-key",
    cdnHostname: "vz-streamy.b-cdn.net",
    fetchImpl: async () =>
      new Response(JSON.stringify({ guid: "bguid-123456" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
  });
  assert.equal(bunnyUpload.provider, "bunny-stream");
  assert.equal(bunnyUpload.storageKey, "bunny/99/bguid-123456");
  assert.equal(bunnyUpload.playbackUrl, "https://vz-streamy.b-cdn.net/bguid-123456/playlist.m3u8");
  assert.match(bunnyUpload.tusHeaders.AuthorizationSignature, /^[0-9a-f]{64}$/);
  assert.equal(JSON.stringify(bunnyUpload).includes("super-secret-bunny-key"), false);

  const cfUpload = await createCloudflareStreamUpload({
    accountId: "acct_1",
    apiToken: "cf-secret-tok",
    customerSubdomain: "customer-xyz",
    fetchImpl: async () =>
      new Response(
        JSON.stringify({
          result: { uid: "cfuid98765", uploadURL: "https://upload.videodelivery.net/cfuid98765" },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
  });
  assert.equal(cfUpload.provider, "cloudflare-stream");
  assert.equal(cfUpload.storageKey, "cf-stream/cfuid98765");
  assert.equal(
    cfUpload.playbackUrl,
    "https://customer-xyz.cloudflarestream.com/cfuid98765/manifest/video.m3u8",
  );

  // CSP headers allow Bunny Stream & Cloudflare Stream/R2
  const rules = await nextConfig.headers();
  const rootRule = rules.find((r) => r.source === "/:path*");
  const csp = rootRule.headers.find((h) => h.key === "Content-Security-Policy")?.value || "";
  assert.match(csp, /media-src[^;]*https:\/\/\*\.b-cdn\.net/);
  assert.match(csp, /media-src[^;]*https:\/\/\*\.cloudflarestream\.com/);
  assert.match(csp, /media-src[^;]*https:\/\/\*\.r2\.dev/);
  assert.match(csp, /connect-src[^;]*https:\/\/\*\.b-cdn\.net/);
  assert.match(csp, /connect-src[^;]*https:\/\/\*\.cloudflarestream\.com/);
  assert.match(csp, /connect-src[^;]*https:\/\/\*\.r2\.dev/);
});

test("EVM RPC URLs are env-configurable with safe defaults", () => {
  // Defaults when env is empty
  assert.equal(getEvmRpcUrl(1, {}), DEFAULT_EVM_RPC_URLS[1]);
  assert.equal(getEvmRpcUrl(11155111, {}), DEFAULT_EVM_RPC_URLS[11155111]);
  assert.equal(getEvmRpcUrl(8453, {}), DEFAULT_EVM_RPC_URLS[8453]);
  assert.equal(getEvmRpcUrl(84532, {}), DEFAULT_EVM_RPC_URLS[84532]);

  // Env overrides respected
  const customCfg = getEvmChainConfig({
    NEXT_PUBLIC_ETH_RPC_URL: "https://eth-mainnet.g.alchemy.com/v2/demo",
    NEXT_PUBLIC_SEPOLIA_RPC_URL: "https://eth-sepolia.g.alchemy.com/v2/demo",
    NEXT_PUBLIC_BASE_RPC_URL: "https://base-mainnet.g.alchemy.com/v2/demo",
    NEXT_PUBLIC_BASE_SEPOLIA_RPC_URL: "https://base-sepolia.g.alchemy.com/v2/demo",
  });
  assert.equal(customCfg[1].rpcUrl, "https://eth-mainnet.g.alchemy.com/v2/demo");
  assert.equal(customCfg[11155111].rpcUrl, "https://eth-sepolia.g.alchemy.com/v2/demo");
  assert.equal(customCfg[8453].rpcUrl, "https://base-mainnet.g.alchemy.com/v2/demo");
  assert.equal(customCfg[84532].rpcUrl, "https://base-sepolia.g.alchemy.com/v2/demo");

  // Server-only ETH_RPC_URL fallback works when NEXT_PUBLIC_ETH_RPC_URL is unset
  assert.equal(
    getEvmRpcUrl(1, { ETH_RPC_URL: "https://rpc.ankr.com/eth" }),
    "https://rpc.ankr.com/eth",
  );

  // Invalid URLs safely fall back to defaults
  assert.equal(
    getEvmRpcUrl(8453, { NEXT_PUBLIC_BASE_RPC_URL: "not-a-valid-url" }),
    DEFAULT_EVM_RPC_URLS[8453],
  );
});
