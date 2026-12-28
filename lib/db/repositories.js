import slugify from "slugify";
import { Redis } from "@upstash/redis";
import { hasDatabase, sql, withTransaction } from "./client.js";
import { createId, getStore } from "./memoryStore.js";

export const SETTLEMENT_BATCH_LIMIT = 1000;
const CAST_QUEUE_MAX_ITEMS = 50;
const CAST_QUEUE_TTL_SECONDS = 86_400;

let cachedCastRedis = null;
let cachedCastRedisSig = "";

function getCastRedisClient(overrideClient) {
  if (overrideClient) return overrideClient;
  const url = String(process.env.UPSTASH_REDIS_REST_URL || "").trim();
  const token = String(process.env.UPSTASH_REDIS_REST_TOKEN || "").trim();
  if (!url || !token) return null;
  const sig = `${url}|${token}`;
  if (!cachedCastRedis || cachedCastRedisSig !== sig) {
    cachedCastRedis = new Redis({ url, token });
    cachedCastRedisSig = sig;
  }
  return cachedCastRedis;
}

function getCastRedisKey(deviceId) {
  return `streamy:cast:${String(deviceId || "").trim()}`;
}

export function resolveSettlementBatchLimit(requested) {
  const n = Number(requested);
  if (!Number.isFinite(n) || n < 1) return SETTLEMENT_BATCH_LIMIT;
  return Math.min(SETTLEMENT_BATCH_LIMIT, Math.floor(n));
}

function makeSlug(base) {
  return slugify(base || "channel", { lower: true, strict: true }).slice(0, 40) || "channel";
}

function normalizeLedgerRow(row) {
  if (!row) return null;
  const grossMicros = Number(row.grossMicros ?? row.gross_micros ?? 0);
  const creatorShareMicros = Number(row.creatorShareMicros ?? row.creator_share_micros ?? 0);
  const platformShareMicros = Number(row.platformShareMicros ?? row.platform_share_micros ?? 0);
  return {
    ...row,
    channelId: row.channelId ?? row.channel_id,
    periodStart: row.periodStart ?? row.period_start,
    periodEnd: row.periodEnd ?? row.period_end,
    grossMicros,
    gross_micros: grossMicros,
    creatorShareMicros,
    creator_share_micros: creatorShareMicros,
    platformShareMicros,
    platform_share_micros: platformShareMicros,
  };
}

function normalizePayoutRow(row) {
  if (!row) return null;
  const amountMicros = Number(row.amountMicros ?? row.amount_micros ?? 0);
  return {
    ...row,
    channelId: row.channelId ?? row.channel_id,
    amountMicros,
    amount_micros: amountMicros,
    externalRef: row.externalRef ?? row.external_ref ?? "",
    external_ref: row.externalRef ?? row.external_ref ?? "",
    createdAt: row.createdAt ?? row.created_at,
  };
}

export async function ensureUserAndChannel({ privyUserId, email = "", wallet = "" }) {
  if (hasDatabase()) {
    const existing = await sql("select * from users where privy_user_id = $1 limit 1", [privyUserId]);
    let user = existing.rows[0];
    if (!user) {
      const userId = createId("usr");
      await sql(
        "insert into users (id, privy_user_id, email, wallet, role) values ($1,$2,$3,$4,'creator')",
        [userId, privyUserId, email, wallet],
      );
      user = { id: userId, privy_user_id: privyUserId, email, wallet };
    }
    const channelRes = await sql("select * from channels where owner_user_id = $1 limit 1", [user.id]);
    let channel = channelRes.rows[0];
    if (!channel) {
      const slug = `${makeSlug(email.split("@")[0] || wallet || "creator")}-${user.id.slice(-4)}`;
      const id = createId("chn");
      await sql(
        "insert into channels (id, owner_user_id, slug, name, status) values ($1,$2,$3,$4,'active')",
        [id, user.id, slug, `${slug}'s Channel`],
      );
      channel = { id, owner_user_id: user.id, slug, name: `${slug}'s Channel`, status: "active" };
    }
    return {
      user: { ...user, privyUserId: user.privyUserId || user.privy_user_id },
      channel: { ...channel, ownerUserId: channel.ownerUserId || channel.owner_user_id },
    };
  }

  const db = getStore();
  let user = db.users.find((u) => u.privyUserId === privyUserId);
  if (!user) {
    user = { id: createId("usr"), privyUserId, privy_user_id: privyUserId, email, wallet, role: "creator" };
    db.users.push(user);
  }
  let channel = db.channels.find((c) => c.ownerUserId === user.id);
  if (!channel) {
    const slug = `${makeSlug(email.split("@")[0] || wallet || "creator")}-${user.id.slice(-4)}`;
    channel = {
      id: createId("chn"),
      ownerUserId: user.id,
      owner_user_id: user.id,
      slug,
      name: `${slug}'s Channel`,
      status: "active",
    };
    db.channels.push(channel);
  }
  return { user, channel };
}

export async function getSessionChannel(privyUserId) {
  if (!privyUserId) return null;
  const { user, channel } = await ensureUserAndChannel({ privyUserId });
  return { user, channel };
}

export async function createVideo({ channelId, title, description, storageKey, blobUrl = "" }) {
  const id = createId("vid");
  if (hasDatabase()) {
    await sql(
      `insert into videos (id, channel_id, storage_key, blob_url, title, description, status, visibility)
       values ($1,$2,$3,$4,$5,$6,'published','public')`,
      [id, channelId, storageKey, blobUrl || "", title, description || ""],
    );
    await sql(
      `insert into channel_items (id, channel_id, video_id, item_type, source_channel_id)
       values ($1,$2,$3,'owned_upload',$2)
       on conflict (channel_id, video_id, item_type) do nothing`,
      [createId("cit"), channelId, id],
    );
    const res = await sql("select * from videos where id = $1", [id]);
    return res.rows[0];
  }

  const video = {
    id,
    channelId,
    title,
    description,
    storageKey,
    blobUrl: blobUrl || "",
    blob_url: blobUrl || "",
    status: "published",
    visibility: "public",
    createdAt: new Date().toISOString(),
  };
  const db = getStore();
  db.videos.push(video);
  db.channelItems.push({
    id: createId("cit"),
    channelId,
    videoId: id,
    itemType: "owned_upload",
    sourceChannelId: channelId,
    note: "",
    createdAt: new Date().toISOString(),
  });
  return video;
}

export async function getChannelBySlug(slug) {
  if (hasDatabase()) {
    const ch = await sql("select * from channels where slug = $1 limit 1", [slug]);
    const channel = ch.rows[0];
    if (!channel) return null;
    const items = await sql(
      `select v.id as id, ci.id as channel_item_id, ci.channel_id, ci.video_id, ci.item_type, ci.source_channel_id, ci.note, ci.created_at,
              v.title, v.description, v.storage_key, v.blob_url, v.status, v.visibility
       from channel_items ci
       join videos v on v.id = ci.video_id
       where ci.channel_id = $1
       order by ci.created_at desc`,
      [channel.id],
    );
    return {
      channel: { ...channel, ownerUserId: channel.ownerUserId || channel.owner_user_id },
      videos: items.rows,
    };
  }

  const db = getStore();
  const channel = db.channels.find((c) => c.slug === slug);
  if (!channel) return null;
  const videos = db.channelItems
    .filter((i) => i.channelId === channel.id)
    .map((item) => {
      const video = db.videos.find((v) => v.id === item.videoId);
      if (!video) return null;
      return {
        ...video,
        channel_item_id: item.id,
        item_type: item.itemType,
        source_channel_id: item.sourceChannelId,
      };
    })
    .filter(Boolean);
  return { channel, videos };
}

export async function getVideoById(videoId) {
  if (hasDatabase()) {
    const vid = await sql("select * from videos where id = $1 limit 1", [videoId]);
    const video = vid.rows[0];
    if (!video) return null;
    const ch = await sql("select * from channels where id = $1 limit 1", [video.channel_id]);
    const channel = ch.rows[0]
      ? { ...ch.rows[0], ownerUserId: ch.rows[0].ownerUserId || ch.rows[0].owner_user_id }
      : null;
    return { video, channel };
  }

  const db = getStore();
  const video = db.videos.find((v) => v.id === videoId);
  if (!video) return null;
  const channel = db.channels.find((c) => c.id === video.channelId) || null;
  return { video, channel };
}

export async function recordPreorder(entry) {
  if (hasDatabase()) {
    await sql("insert into preorders (id, name, email, organization) values ($1,$2,$3,$4)", [
      createId("pre"),
      entry.name,
      entry.email,
      entry.organization || "",
    ]);
    return;
  }

  const db = getStore();
  db.preorders.push({ id: createId("pre"), ...entry, createdAt: new Date().toISOString() });
}

export async function recordAdEvent(event) {
  const idempotencyKey = event.idempotencyKey || null;
  const safeRevenueMicros = Math.max(0, Math.floor(Number(event.revenueMicros || 0)));
  if (hasDatabase()) {
    try {
      await sql(
        `insert into ad_events
        (id, video_id, channel_id, event_type, idempotency_key, revenue_micros, viewer_session, ip_hash, user_agent)
        values ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
        [
          createId("ade"),
          event.videoId,
          event.channelId,
          event.eventType,
          idempotencyKey,
          safeRevenueMicros,
          event.viewerSession || "",
          event.ipHash || "",
          event.userAgent || "",
        ],
      );
      return { accepted: true, duplicate: false };
    } catch (error) {
      if (String(error?.message || "").includes("ad_events_idempotency_key_idx")) {
        return { accepted: true, duplicate: true };
      }
      throw error;
    }
  }

  const db = getStore();
  if (idempotencyKey && db.adEventKeys.has(idempotencyKey)) {
    return { accepted: true, duplicate: true };
  }
  if (idempotencyKey) db.adEventKeys.add(idempotencyKey);
  db.adEvents.push({
    id: createId("ade"),
    createdAt: new Date().toISOString(),
    ...event,
    revenueMicros: safeRevenueMicros,
    settledLedgerId: null,
  });
  return { accepted: true, duplicate: false };
}

export async function settleChannelRevenue(channelId, options = {}) {
  const source = options.source || "events";
  const overrideGrossMicros = options.overrideGrossMicros;
  const hasOverride = overrideGrossMicros !== undefined && overrideGrossMicros !== null;
  const ledgerStatus = source === "panorama-batch" ? "reconciled" : "pending";
  const batchLimit = resolveSettlementBatchLimit(options.batchLimit);
  const runTx = options.withTransactionImpl || withTransaction;
  const useDb = options.useDatabase !== undefined ? Boolean(options.useDatabase) : hasDatabase();

  if (useDb) {
    const { row, batchSize, hasMore } = await runTx(async (client) => {
      let gross = 0;
      let eventIds = [];
      let moreRemaining = false;
      if (hasOverride) {
        gross = Math.max(0, Math.floor(Number(overrideGrossMicros) || 0));
      } else {
        const unsettled = await client.query(
          `with batch as (
             select id, revenue_micros
             from ad_events
             where channel_id = $1 and settled_ledger_id is null
             order by created_at asc, id asc
             limit $2
             for update skip locked
           )
           select id, revenue_micros from batch`,
          [channelId, batchLimit],
        );
        eventIds = unsettled.rows.map((r) => r.id);
        gross = unsettled.rows.reduce((sum, r) => sum + Math.max(0, Number(r.revenue_micros || 0)), 0);
      }

      const creator = Math.floor(gross * 0.2);
      const platform = gross - creator;
      const id = createId("rev");
      const periodStart = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
      const periodEnd = new Date().toISOString();

      await client.query(
        `insert into revenue_ledger
         (id, channel_id, period_start, period_end, gross_micros, creator_share_micros, platform_share_micros, status)
         values ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [id, channelId, periodStart, periodEnd, gross, creator, platform, ledgerStatus],
      );

      if (eventIds.length > 0) {
        await client.query(
          "update ad_events set settled_ledger_id = $1, settled_at = now() where id = any($2::text[])",
          [id, eventIds],
        );
        if (eventIds.length >= batchLimit) {
          const remaining = await client.query(
            "select exists(select 1 from ad_events where channel_id = $1 and settled_ledger_id is null) as has_more",
            [channelId],
          );
          moreRemaining = Boolean(remaining.rows?.[0]?.has_more);
        }
      }

      const inserted = await client.query("select * from revenue_ledger where id = $1", [id]);
      return {
        row: inserted.rows[0],
        batchSize: eventIds.length,
        hasMore: moreRemaining,
      };
    });
    return {
      ...normalizeLedgerRow(row),
      batchSize,
      batchLimit,
      hasMore,
    };
  }

  const db = getStore();
  let gross = 0;
  let batch = [];
  let hasMore = false;
  if (hasOverride) {
    gross = Math.max(0, Math.floor(Number(overrideGrossMicros) || 0));
  } else {
    const allUnsettled = db.adEvents
      .filter((e) => e.channelId === channelId && !e.settledLedgerId)
      .sort((a, b) => String(a.createdAt || "").localeCompare(String(b.createdAt || "")));
    batch = allUnsettled.slice(0, batchLimit);
    hasMore = allUnsettled.length > batchLimit;
    gross = batch.reduce((sum, e) => sum + Math.max(0, Number(e.revenueMicros || 0)), 0);
  }
  const creator = Math.floor(gross * 0.2);
  const platform = gross - creator;
  const id = createId("rev");
  const periodEnd = new Date().toISOString();
  const item = normalizeLedgerRow({
    id,
    channelId,
    periodStart: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString(),
    periodEnd,
    grossMicros: gross,
    creatorShareMicros: creator,
    platformShareMicros: platform,
    status: ledgerStatus,
  });
  db.revenueLedger.push(item);
  for (const evt of batch) {
    evt.settledLedgerId = id;
    evt.settledAt = periodEnd;
  }
  return {
    ...item,
    batchSize: batch.length,
    batchLimit,
    hasMore,
  };
}

export async function getRevenueForChannel(channelId) {
  if (hasDatabase()) {
    const res = await sql(
      "select * from revenue_ledger where channel_id = $1 order by period_end desc",
      [channelId],
    );
    return res.rows.map(normalizeLedgerRow);
  }

  const db = getStore();
  return db.revenueLedger.filter((r) => r.channelId === channelId).map(normalizeLedgerRow);
}

export async function getChannelAvailableBalanceMicros(channelId) {
  if (hasDatabase()) {
    const ledgerRes = await sql(
      "select coalesce(sum(creator_share_micros), 0)::bigint as earned from revenue_ledger where channel_id = $1",
      [channelId],
    );
    const payoutsRes = await sql(
      "select coalesce(sum(amount_micros), 0)::bigint as reserved from payouts where channel_id = $1 and status in ('pending', 'paid')",
      [channelId],
    );
    const earned = Number(ledgerRes.rows[0]?.earned || 0);
    const reserved = Number(payoutsRes.rows[0]?.reserved || 0);
    return Math.max(0, earned - reserved);
  }

  const db = getStore();
  const earned = db.revenueLedger
    .filter((r) => r.channelId === channelId)
    .reduce((sum, r) => sum + Number(r.creatorShareMicros ?? r.creator_share_micros ?? 0), 0);
  const reserved = db.payouts
    .filter((p) => p.channelId === channelId && (p.status === "pending" || p.status === "paid"))
    .reduce((sum, p) => sum + Number(p.amountMicros ?? p.amount_micros ?? 0), 0);
  return Math.max(0, earned - reserved);
}

export async function listChannels() {
  if (hasDatabase()) {
    const res = await sql("select * from channels order by created_at desc");
    return res.rows;
  }
  return getStore().channels;
}

export async function setChannelStatus(channelId, status) {
  if (hasDatabase()) {
    await sql("update channels set status = $2 where id = $1", [channelId, status]);
    const res = await sql("select * from channels where id = $1", [channelId]);
    return res.rows[0] || null;
  }

  const db = getStore();
  const channel = db.channels.find((c) => c.id === channelId);
  if (!channel) return null;
  channel.status = status;
  return channel;
}

export async function listAdEvents() {
  if (hasDatabase()) {
    const res = await sql("select * from ad_events order by created_at desc limit 500");
    return res.rows.map((row) => ({
      id: row.id,
      videoId: row.video_id,
      channelId: row.channel_id,
      eventType: row.event_type,
      revenueMicros: Number(row.revenue_micros || 0),
      viewerSession: row.viewer_session,
      settledLedgerId: row.settled_ledger_id || null,
      createdAt: row.created_at,
    }));
  }
  return getStore().adEvents;
}

export async function addVideoToChannel({ channelId, videoId, itemType, sourceChannelId = "", note = "" }) {
  if (hasDatabase()) {
    await sql(
      `insert into channel_items (id, channel_id, video_id, item_type, source_channel_id, note)
       values ($1,$2,$3,$4,$5,$6)
       on conflict (channel_id, video_id, item_type) do update set note = excluded.note`,
      [createId("cit"), channelId, videoId, itemType, sourceChannelId, note],
    );
    const res = await sql(
      "select * from channel_items where channel_id = $1 and video_id = $2 and item_type = $3 limit 1",
      [channelId, videoId, itemType],
    );
    return res.rows[0];
  }

  const db = getStore();
  const existing = db.channelItems.find(
    (item) => item.channelId === channelId && item.videoId === videoId && item.itemType === itemType,
  );
  if (existing) return existing;
  const item = {
    id: createId("cit"),
    channelId,
    videoId,
    itemType,
    sourceChannelId,
    note,
    createdAt: new Date().toISOString(),
  };
  db.channelItems.push(item);
  return item;
}

export async function createPayoutRequest({ channelId, amountMicros, destination }) {
  const amount = Math.floor(Number(amountMicros));
  if (!Number.isFinite(amount) || amount <= 0) {
    const err = new Error("Payout amount must be a positive integer in micros");
    err.code = "INVALID_AMOUNT";
    throw err;
  }

  if (hasDatabase()) {
    const row = await withTransaction(async (client) => {
      await client.query("select pg_advisory_xact_lock(hashtext($1))", [String(channelId)]);
      const ledgerRes = await client.query(
        "select coalesce(sum(creator_share_micros), 0)::bigint as earned from revenue_ledger where channel_id = $1",
        [channelId],
      );
      const payoutsRes = await client.query(
        "select coalesce(sum(amount_micros), 0)::bigint as reserved from payouts where channel_id = $1 and status in ('pending', 'paid')",
        [channelId],
      );
      const earned = Number(ledgerRes.rows[0]?.earned || 0);
      const reserved = Number(payoutsRes.rows[0]?.reserved || 0);
      const available = Math.max(0, earned - reserved);
      if (amount > available) {
        const err = new Error("Requested payout exceeds available settled balance");
        err.code = "INSUFFICIENT_BALANCE";
        err.availableMicros = available;
        throw err;
      }

      const id = createId("pay");
      await client.query(
        `insert into payouts (id, channel_id, amount_micros, destination, status)
         values ($1,$2,$3,$4,'pending')`,
        [id, channelId, amount, destination || ""],
      );
      const res = await client.query("select * from payouts where id = $1", [id]);
      return res.rows[0];
    });
    return normalizePayoutRow(row);
  }

  const available = await getChannelAvailableBalanceMicros(channelId);
  if (amount > available) {
    const err = new Error("Requested payout exceeds available settled balance");
    err.code = "INSUFFICIENT_BALANCE";
    err.availableMicros = available;
    throw err;
  }

  const db = getStore();
  const payout = normalizePayoutRow({
    id: createId("pay"),
    channelId,
    amountMicros: amount,
    destination: destination || "",
    status: "pending",
    externalRef: "",
    createdAt: new Date().toISOString(),
  });
  db.payouts.push(payout);
  return payout;
}

export async function listPayouts(channelId) {
  if (hasDatabase()) {
    const res = await sql("select * from payouts where channel_id = $1 order by created_at desc", [channelId]);
    return res.rows.map(normalizePayoutRow);
  }
  return getStore().payouts.filter((p) => p.channelId === channelId).map(normalizePayoutRow);
}

export async function updatePayoutStatus({ payoutId, status, externalRef = "" }) {
  if (status !== "paid" && status !== "failed") {
    const err = new Error("Payout transition target status must be 'paid' or 'failed'");
    err.code = "INVALID_STATE_TRANSITION";
    throw err;
  }

  if (hasDatabase()) {
    const updated = await sql(
      "update payouts set status = $2, external_ref = $3 where id = $1 and status = 'pending' returning *",
      [payoutId, status, externalRef],
    );
    if (updated.rows[0]) {
      return normalizePayoutRow(updated.rows[0]);
    }
    const existing = await sql("select * from payouts where id = $1", [payoutId]);
    if (!existing.rows[0]) return null;
    const err = new Error(`Cannot transition payout from '${existing.rows[0].status}' to '${status}'`);
    err.code = "INVALID_STATE_TRANSITION";
    throw err;
  }

  const db = getStore();
  const payout = db.payouts.find((p) => p.id === payoutId);
  if (!payout) return null;
  if (payout.status !== "pending") {
    const err = new Error(`Cannot transition payout from '${payout.status}' to '${status}'`);
    err.code = "INVALID_STATE_TRANSITION";
    throw err;
  }
  payout.status = status;
  payout.externalRef = externalRef;
  payout.external_ref = externalRef;
  return normalizePayoutRow(payout);
}

export async function createContentReport({ reporterPrivyUserId, targetType, targetId, reason, notes = "" }) {
  const id = createId("rep");
  if (hasDatabase()) {
    await sql(
      `insert into content_reports (id, reporter_privy_user_id, target_type, target_id, reason, notes, status)
       values ($1,$2,$3,$4,$5,$6,'open')`,
      [id, reporterPrivyUserId || "", targetType, targetId, reason, notes || ""],
    );
    const res = await sql("select * from content_reports where id = $1", [id]);
    return res.rows[0];
  }
  const row = {
    id,
    reporter_privy_user_id: reporterPrivyUserId || "",
    target_type: targetType,
    target_id: targetId,
    reason,
    notes: notes || "",
    status: "open",
    created_at: new Date().toISOString(),
  };
  getStore().contentReports.push(row);
  return row;
}

export async function listContentReports(limit = 200) {
  const n = Math.min(500, Math.max(1, Number(limit) || 200));
  if (hasDatabase()) {
    const res = await sql("select * from content_reports order by created_at desc limit $1", [n]);
    return res.rows;
  }
  return [...getStore().contentReports].sort((a, b) => (a.created_at < b.created_at ? 1 : -1)).slice(0, n);
}

export async function updateContentReportStatus(reportId, status) {
  if (hasDatabase()) {
    await sql("update content_reports set status = $2 where id = $1", [reportId, status]);
    const res = await sql("select * from content_reports where id = $1", [reportId]);
    return res.rows[0] || null;
  }
  const db = getStore();
  const r = db.contentReports.find((x) => x.id === reportId);
  if (!r) return null;
  r.status = status;
  return r;
}

function normalizePairedDeviceRow(row) {
  if (!row) return null;
  const ownerUserId = row.ownerUserId ?? row.owner_user_id ?? "";
  const pairedAt = row.pairedAt ?? row.paired_at ?? new Date().toISOString();
  return {
    id: row.id || "",
    deviceId: row.deviceId ?? row.device_id ?? "",
    deviceName: row.deviceName ?? row.device_name ?? "Streamy Stick",
    ownerUserId,
    userId: ownerUserId,
    status: row.status || "approved",
    pairedAt: pairedAt instanceof Date ? pairedAt.toISOString() : String(pairedAt),
  };
}

export async function listPairedDevices(ownerUserId, options = {}) {
  const uid = String(ownerUserId || "").trim();
  if (!uid) return [];
  const runSql = options.sqlImpl || sql;
  const useDb = options.useDatabase !== undefined ? Boolean(options.useDatabase) : hasDatabase();
  if (useDb) {
    const res = await runSql(
      `select id, owner_user_id, device_id, device_name, status, paired_at
       from paired_devices
       where owner_user_id = $1
       order by paired_at desc`,
      [uid],
    );
    return res.rows.map(normalizePairedDeviceRow);
  }
  const list = getStore().pairedDevices.get(uid) || [];
  return list.map(normalizePairedDeviceRow);
}

export async function upsertPairedDevice(
  { ownerUserId, deviceId, deviceName = "Streamy Stick", status = "approved", pairedAt },
  options = {},
) {
  const uid = String(ownerUserId || "").trim();
  const did = String(deviceId || "").trim();
  const name = String(deviceName || "Streamy Stick").trim() || "Streamy Stick";
  const st = String(status || "approved").trim() || "approved";
  const nowIso = pairedAt ? new Date(pairedAt).toISOString() : new Date().toISOString();
  const runSql = options.sqlImpl || sql;
  const useDb = options.useDatabase !== undefined ? Boolean(options.useDatabase) : hasDatabase();

  if (useDb) {
    const id = createId("dev");
    const res = await runSql(
      `insert into paired_devices (id, owner_user_id, device_id, device_name, status, paired_at, updated_at)
       values ($1, $2, $3, $4, $5, $6, now())
       on conflict (owner_user_id, device_id) do update
         set device_name = excluded.device_name,
             status = excluded.status,
             updated_at = now()
       returning id, owner_user_id, device_id, device_name, status, paired_at`,
      [id, uid, did, name, st, nowIso],
    );
    return normalizePairedDeviceRow(res.rows[0]);
  }

  const store = getStore().pairedDevices;
  const existing = store.get(uid) || [];
  const prev = existing.find((d) => d.deviceId === did);
  const record = normalizePairedDeviceRow({
    id: prev?.id || createId("dev"),
    ownerUserId: uid,
    deviceId: did,
    deviceName: name,
    status: st,
    pairedAt: prev?.pairedAt || nowIso,
  });
  const next = [record, ...existing.filter((d) => d.deviceId !== did)];
  store.set(uid, next);
  return record;
}

export async function userOwnsPairedDevice(ownerUserId, deviceId, options = {}) {
  const uid = String(ownerUserId || "").trim();
  const did = String(deviceId || "").trim();
  if (!uid || !did) return false;
  const runSql = options.sqlImpl || sql;
  const useDb = options.useDatabase !== undefined ? Boolean(options.useDatabase) : hasDatabase();
  if (useDb) {
    const res = await runSql(
      "select 1 from paired_devices where owner_user_id = $1 and device_id = $2 limit 1",
      [uid, did],
    );
    return res.rows.length > 0;
  }
  const existing = getStore().pairedDevices.get(uid) || [];
  return existing.some((d) => d.deviceId === did);
}

function normalizeCastRow(row, backend = "postgres") {
  if (!row) return null;
  const ownerUserId = row.ownerUserId ?? row.owner_user_id ?? row.requestedBy ?? "";
  const queuedAt = row.queuedAt ?? row.queued_at ?? new Date().toISOString();
  return {
    id: row.id || "",
    deviceId: row.deviceId ?? row.device_id ?? "",
    ownerUserId,
    requestedBy: ownerUserId,
    videoId: row.videoId ?? row.video_id ?? "",
    title: row.title || "Cast Video",
    uri: row.uri || "",
    captionUri: row.captionUri ?? row.caption_uri ?? null,
    startPositionMs: Math.max(0, Math.floor(Number(row.startPositionMs ?? row.start_position_ms ?? 0))),
    status: row.status || "queued",
    queuedAt: queuedAt instanceof Date ? queuedAt.toISOString() : String(queuedAt),
    backend: row.backend || backend,
  };
}

export async function enqueueDeviceCast(command, options = {}) {
  const id = createId("cst");
  const queuedAt = new Date().toISOString();
  const entry = normalizeCastRow(
    {
      id,
      deviceId: command.deviceId,
      ownerUserId: command.ownerUserId || command.requestedBy || "",
      videoId: command.videoId,
      title: command.title || "Cast Video",
      uri: command.uri,
      captionUri: command.captionUri || null,
      startPositionMs: command.startPositionMs || 0,
      status: "queued",
      queuedAt,
    },
    "memory",
  );

  const redis = options.useRedis === false ? null : getCastRedisClient(options.redisClient);
  if (redis) {
    try {
      const key = getCastRedisKey(entry.deviceId);
      const serialized = JSON.stringify({ ...entry, backend: "upstash" });
      await redis.lpush(key, serialized);
      if (typeof redis.ltrim === "function") {
        await redis.ltrim(key, 0, CAST_QUEUE_MAX_ITEMS - 1);
      }
      if (typeof redis.expire === "function") {
        await redis.expire(key, CAST_QUEUE_TTL_SECONDS);
      }
      return { ...entry, backend: "upstash" };
    } catch (err) {
      console.warn(
        "[streamy] Upstash cast queue unavailable; falling back to Postgres/memory:",
        err?.message || err,
      );
    }
  }

  const runSql = options.sqlImpl || sql;
  const useDb = options.useDatabase !== undefined ? Boolean(options.useDatabase) : hasDatabase();
  if (useDb) {
    const res = await runSql(
      `insert into device_cast_queue
       (id, device_id, owner_user_id, video_id, title, uri, caption_uri, start_position_ms, status, queued_at)
       values ($1, $2, $3, $4, $5, $6, $7, $8, 'queued', $9)
       returning id, device_id, owner_user_id, video_id, title, uri, caption_uri, start_position_ms, status, queued_at`,
      [
        entry.id,
        entry.deviceId,
        entry.ownerUserId,
        entry.videoId,
        entry.title,
        entry.uri,
        entry.captionUri,
        entry.startPositionMs,
        entry.queuedAt,
      ],
    );
    return normalizeCastRow(res.rows[0], "postgres");
  }

  const store = getStore().deviceCastQueue;
  const current = store.get(entry.deviceId) || [];
  const memEntry = { ...entry, backend: "memory" };
  store.set(entry.deviceId, [memEntry, ...current].slice(0, CAST_QUEUE_MAX_ITEMS));
  return memEntry;
}

export async function listDeviceCastQueue(deviceId, options = {}) {
  const did = String(deviceId || "").trim();
  if (!did) return [];
  const limit = Math.min(CAST_QUEUE_MAX_ITEMS, Math.max(1, Math.floor(Number(options.limit) || 20)));

  const redis = options.useRedis === false ? null : getCastRedisClient(options.redisClient);
  if (redis) {
    try {
      const key = getCastRedisKey(did);
      const rawItems = await redis.lrange(key, 0, limit - 1);
      if (Array.isArray(rawItems)) {
        return rawItems
          .map((item) => {
            try {
              const parsed = typeof item === "string" ? JSON.parse(item) : item;
              return normalizeCastRow(parsed, "upstash");
            } catch {
              return null;
            }
          })
          .filter(Boolean);
      }
    } catch {
      // Fall through to Postgres / memory
    }
  }

  const runSql = options.sqlImpl || sql;
  const useDb = options.useDatabase !== undefined ? Boolean(options.useDatabase) : hasDatabase();
  if (useDb) {
    const res = await runSql(
      `select id, device_id, owner_user_id, video_id, title, uri, caption_uri, start_position_ms, status, queued_at
       from device_cast_queue
       where device_id = $1 and consumed_at is null
       order by queued_at desc
       limit $2`,
      [did, limit],
    );
    return res.rows.map((r) => normalizeCastRow(r, "postgres"));
  }

  const list = getStore().deviceCastQueue.get(did) || [];
  return list.slice(0, limit).map((r) => normalizeCastRow(r, "memory"));
}

function normalizeSplitterDestinationRow(row) {
  if (!row) return null;
  let collaborators = row.collaborators;
  if (typeof collaborators === "string") {
    try {
      collaborators = JSON.parse(collaborators);
    } catch {
      collaborators = [];
    }
  }
  if (!Array.isArray(collaborators)) collaborators = [];
  const rawChainId = row.chainId ?? row.chain_id;
  const updatedAt = row.updatedAt ?? row.updated_at ?? new Date().toISOString();
  return {
    channelId: row.channelId ?? row.channel_id ?? "",
    chainFamily: row.chainFamily ?? row.chain_family ?? "solana",
    network: row.network || "",
    asset: row.asset || "USDC",
    destinationType: row.destinationType ?? row.destination_type ?? "splitter",
    address: row.address || "",
    chainId: rawChainId === null || rawChainId === undefined ? null : Number(rawChainId),
    tokenAddress: row.tokenAddress ?? row.token_address ?? "",
    panoramaSplitPoolId: row.panoramaSplitPoolId ?? row.panorama_split_pool_id ?? null,
    splitterProgramId: row.splitterProgramId ?? row.splitter_program_id ?? null,
    collaborators,
    updatedAt: updatedAt instanceof Date ? updatedAt.toISOString() : String(updatedAt),
  };
}

export async function getSplitterDestination(channelId, options = {}) {
  const cid = String(channelId || "").trim();
  if (!cid) return null;
  const runSql = options.sqlImpl || sql;
  const useDb = options.useDatabase !== undefined ? Boolean(options.useDatabase) : hasDatabase();
  if (useDb) {
    const res = await runSql("select * from splitter_destinations where channel_id = $1 limit 1", [cid]);
    return normalizeSplitterDestinationRow(res.rows[0] || null);
  }
  return normalizeSplitterDestinationRow(getStore().splitterDestinations.get(cid) || null);
}

export async function upsertSplitterDestination(record, options = {}) {
  const normalized = normalizeSplitterDestinationRow({
    ...record,
    updatedAt: record.updatedAt || new Date().toISOString(),
  });
  const runSql = options.sqlImpl || sql;
  const useDb = options.useDatabase !== undefined ? Boolean(options.useDatabase) : hasDatabase();
  if (useDb) {
    const res = await runSql(
      `insert into splitter_destinations (
         channel_id, chain_family, network, asset, destination_type, address,
         chain_id, token_address, panorama_split_pool_id, splitter_program_id,
         collaborators, updated_at
       )
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,$12)
       on conflict (channel_id) do update set
         chain_family = excluded.chain_family,
         network = excluded.network,
         asset = excluded.asset,
         destination_type = excluded.destination_type,
         address = excluded.address,
         chain_id = excluded.chain_id,
         token_address = excluded.token_address,
         panorama_split_pool_id = excluded.panorama_split_pool_id,
         splitter_program_id = excluded.splitter_program_id,
         collaborators = excluded.collaborators,
         updated_at = excluded.updated_at
       returning *`,
      [
        normalized.channelId,
        normalized.chainFamily,
        normalized.network,
        normalized.asset,
        normalized.destinationType,
        normalized.address,
        normalized.chainId,
        normalized.tokenAddress,
        normalized.panoramaSplitPoolId,
        normalized.splitterProgramId,
        JSON.stringify(normalized.collaborators || []),
        normalized.updatedAt,
      ],
    );
    return normalizeSplitterDestinationRow(res.rows[0]);
  }
  getStore().splitterDestinations.set(normalized.channelId, normalized);
  return normalized;
}
