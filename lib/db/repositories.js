import slugify from "slugify";
import { hasDatabase, sql } from "./client";
import { createId, getStore } from "./memoryStore";

function makeSlug(base) {
  return slugify(base || "channel", { lower: true, strict: true }).slice(0, 40) || "channel";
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
    return { user, channel };
  }

  const db = getStore();
  let user = db.users.find((u) => u.privyUserId === privyUserId);
  if (!user) {
    user = { id: createId("usr"), privyUserId, email, wallet, role: "creator" };
    db.users.push(user);
  }
  let channel = db.channels.find((c) => c.ownerUserId === user.id);
  if (!channel) {
    const slug = `${makeSlug(email.split("@")[0] || wallet || "creator")}-${user.id.slice(-4)}`;
    channel = { id: createId("chn"), ownerUserId: user.id, slug, name: `${slug}'s Channel`, status: "active" };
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
      `select ci.*, v.title, v.description, v.storage_key, v.blob_url, v.status, v.visibility
       from channel_items ci
       join videos v on v.id = ci.video_id
       where ci.channel_id = $1
       order by ci.created_at desc`,
      [channel.id],
    );
    return { channel, videos: items.rows };
  }

  const db = getStore();
  const channel = db.channels.find((c) => c.slug === slug);
  if (!channel) return null;
  const videos = db.channelItems
    .filter((i) => i.channelId === channel.id)
    .map((item) => {
      const video = db.videos.find((v) => v.id === item.videoId);
      return { ...video, item_type: item.itemType, source_channel_id: item.sourceChannelId };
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
    return { video, channel: ch.rows[0] };
  }

  const db = getStore();
  const video = db.videos.find((v) => v.id === videoId);
  if (!video) return null;
  const channel = db.channels.find((c) => c.id === video.channelId);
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
          Number(event.revenueMicros || 0),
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
  db.adEvents.push({ id: createId("ade"), createdAt: new Date().toISOString(), ...event });
  return { accepted: true, duplicate: false };
}

export async function settleChannelRevenue(channelId, options = {}) {
  const source = options.source || "events";
  const overrideGrossMicros = options.overrideGrossMicros;
  if (hasDatabase()) {
    let gross;
    if (overrideGrossMicros !== undefined && overrideGrossMicros !== null) {
      gross = Number(overrideGrossMicros);
    } else {
      const sumResult = await sql(
        "select coalesce(sum(revenue_micros),0)::bigint as gross from ad_events where channel_id = $1",
        [channelId],
      );
      gross = Number(sumResult.rows[0]?.gross || 0);
    }
    const creator = Math.floor(gross * 0.2);
    const platform = gross - creator;
    const id = createId("rev");
    const periodStart = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
    const periodEnd = new Date().toISOString();
    await sql(
      `insert into revenue_ledger
       (id, channel_id, period_start, period_end, gross_micros, creator_share_micros, platform_share_micros, status)
       values ($1,$2,$3,$4,$5,$6,$7,'pending')`,
      [id, channelId, periodStart, periodEnd, gross, creator, platform],
    );
    await sql(
      `update revenue_ledger set status = $2 where id = $1`,
      [id, source === "panorama-batch" ? "reconciled" : "pending"],
    );
    const row = await sql("select * from revenue_ledger where id = $1", [id]);
    return row.rows[0];
  }

  const db = getStore();
  const gross =
    Number(overrideGrossMicros) ||
    db.adEvents
      .filter((e) => e.channelId === channelId)
      .reduce((sum, e) => sum + Number(e.revenueMicros || 0), 0);
  const creator = Math.floor(gross * 0.2);
  const platform = gross - creator;
  const item = {
    id: createId("rev"),
    channelId,
    periodStart: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString(),
    periodEnd: new Date().toISOString(),
    grossMicros: gross,
    creatorShareMicros: creator,
    platformShareMicros: platform,
    status: source === "panorama-batch" ? "reconciled" : "pending",
  };
  db.revenueLedger.push(item);
  return item;
}

export async function getRevenueForChannel(channelId) {
  if (hasDatabase()) {
    const res = await sql(
      "select * from revenue_ledger where channel_id = $1 order by period_end desc",
      [channelId],
    );
    return res.rows;
  }

  const db = getStore();
  return db.revenueLedger.filter((r) => r.channelId === channelId);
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
  if (hasDatabase()) {
    const id = createId("pay");
    await sql(
      `insert into payouts (id, channel_id, amount_micros, destination, status)
       values ($1,$2,$3,$4,'pending')`,
      [id, channelId, Number(amountMicros || 0), destination || ""],
    );
    const res = await sql("select * from payouts where id = $1", [id]);
    return res.rows[0];
  }
  const db = getStore();
  const payout = {
    id: createId("pay"),
    channelId,
    amountMicros: Number(amountMicros || 0),
    destination: destination || "",
    status: "pending",
    externalRef: "",
    createdAt: new Date().toISOString(),
  };
  db.payouts.push(payout);
  return payout;
}

export async function listPayouts(channelId) {
  if (hasDatabase()) {
    const res = await sql("select * from payouts where channel_id = $1 order by created_at desc", [channelId]);
    return res.rows;
  }
  return getStore().payouts.filter((p) => p.channelId === channelId);
}

export async function updatePayoutStatus({ payoutId, status, externalRef = "" }) {
  if (hasDatabase()) {
    await sql(
      "update payouts set status = $2, external_ref = $3 where id = $1",
      [payoutId, status, externalRef],
    );
    const res = await sql("select * from payouts where id = $1", [payoutId]);
    return res.rows[0] || null;
  }
  const db = getStore();
  const payout = db.payouts.find((p) => p.id === payoutId);
  if (!payout) return null;
  payout.status = status;
  payout.externalRef = externalRef;
  return payout;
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
