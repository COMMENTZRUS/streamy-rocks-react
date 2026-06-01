import crypto, { randomUUID } from "node:crypto";
import { AdProvider } from "./provider";

function panoramaBaseUrl() {
  return String(process.env.PANORAMA_API_BASE_URL || "").replace(/\/$/, "");
}

function hasPanoramaConfig() {
  return Boolean(panoramaBaseUrl());
}

function displayAuthHeaders() {
  const apiKey = String(process.env.PANORAMA_API_KEY || "").trim();
  if (!apiKey) return {};
  return {
    Authorization: `Bearer ${apiKey}`,
    "X-Panorama-Display-Key": apiKey,
  };
}

function stableStringify(obj) {
  if (obj === null || typeof obj !== "object" || Array.isArray(obj)) {
    return JSON.stringify(obj);
  }
  const keys = Object.keys(obj).sort();
  const acc = {};
  for (const key of keys) acc[key] = obj[key];
  return JSON.stringify(acc);
}

function mockPublisherSignature(body) {
  const { signature: _sig, ...rest } = body;
  const canonical = stableStringify(rest);
  const hash = crypto
    .createHash("sha256")
    .update(`panorama:mock-sig:v1:${canonical}`, "utf8")
    .digest("hex");
  return `0x${(hash + hash).slice(0, 128)}`;
}

function placementConfig(context = {}) {
  const placementId =
    String(context.placementId || process.env.PANORAMA_PLACEMENT_ID || "").trim() ||
    "demo-video-preroll-streamy";
  const publisherId =
    String(context.publisherId || process.env.PANORAMA_PUBLISHER_ID || "").trim() ||
    "pub_topnews_network";
  return { placementId, publisherId };
}

async function panoramaGet(path) {
  const base = panoramaBaseUrl();
  if (!base) return null;
  try {
    const res = await fetch(`${base}${path}`, {
      method: "GET",
      headers: displayAuthHeaders(),
      cache: "no-store",
    });
    if (res.status === 204 || !res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

async function panoramaPost(path, payload) {
  const base = panoramaBaseUrl();
  if (!base) return null;
  try {
    const res = await fetch(`${base}${path}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...displayAuthHeaders(),
        ...(payload?.correlationId
          ? { "x-ecosystem-correlation-id": String(payload.correlationId) }
          : {}),
      },
      body: JSON.stringify(payload),
      cache: "no-store",
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

function newEventId(prefix) {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

export class PanoramaAdProvider extends AdProvider {
  async requestAdSlot(context) {
    const base = panoramaBaseUrl();
    if (!base) {
      return {
        provider: "panorama",
        adId: `ad_${context.videoId}_${Date.now()}`,
        campaignId: "panorama-campaign-demo",
        cpmMicros: 2500000,
        source: "mock",
      };
    }

    if (context.videoId) {
      const playback = await panoramaGet(
        `/v1/creator-videos/by-external/streamy/${encodeURIComponent(context.videoId)}/playback`
      );
      const slots = Array.isArray(playback?.data?.adSlots) ? playback.data.adSlots : [];
      const preroll =
        slots.find((slot) => String(slot.slotType || "") === "preroll") || slots[0] || null;
      const creative = preroll?.creative;
      if (preroll && creative) {
        return {
          provider: "panorama",
          adId: String(preroll.creativeId || preroll.slotId || `ad_${context.videoId}`),
          campaignId: String(preroll.campaignId || "panorama-campaign-live"),
          cpmMicros: Number(preroll.bidMicros || 2_500_000),
          creativeId: preroll.creativeId || null,
          decisionId: playback?.data?.videoId || null,
          source: "live",
        };
      }
    }

    const { placementId, publisherId } = placementConfig(context);
    const viewerKey = String(context.channelId || context.videoId || "").slice(0, 128);
    const query = new URLSearchParams({
      placementId,
      publisherId,
      ...(viewerKey ? { viewerKey } : {}),
    });
    const decision = await panoramaGet(`/v1/display/ads?${query.toString()}`);
    const data = decision?.data;
    if (data?.campaignId) {
      return {
        provider: "panorama",
        adId: String(data.creativeId || data.lineItemId || data.decisionId),
        campaignId: data.campaignId,
        cpmMicros: Math.round(Number(data.bid || 0) * 1_000_000),
        creativeId: data.creativeId || null,
        decisionId: data.decisionId || null,
        placementId,
        publisherId,
        source: "live",
      };
    }

    return {
      provider: "panorama",
      adId: `ad_${context.videoId}_${Date.now()}`,
      campaignId: "panorama-campaign-demo",
      cpmMicros: 2500000,
      source: "fallback",
    };
  }

  async reportImpression(payload) {
    const live = await this.#emitIngest("impression", payload);
    if (live) return { accepted: true, source: "live", ...live };
    return { accepted: true, ...payload };
  }

  async reportCompletion(payload) {
    const live = await this.#emitIngest("completion", payload);
    if (live) return { accepted: true, source: "live", ...live };
    return { accepted: true, ...payload };
  }

  async #emitIngest(kind, payload) {
    if (!hasPanoramaConfig()) return null;
    const { placementId, publisherId } = placementConfig(payload);
    const eventId = newEventId(`evt_${kind}`);
    const correlationId =
      String(payload.correlationId || payload.sessionId || randomUUID());
    const body = {
      schemaVersion: 1,
      eventId,
      placementId: payload.placementId || placementId,
      campaignId: payload.campaignId || "cmp_panorama_display_network_seed",
      correlationId,
      publisherId: payload.publisherId || publisherId,
      surface: payload.videoId ? "streamy-tv" : "display",
      ctx: {
        source: "streamy-rocks-react",
        kind,
        videoId: payload.videoId || null,
        channelId: payload.channelId || null,
        adId: payload.adId || null,
      },
      ...(payload.decisionId ? { decisionId: payload.decisionId } : {}),
      ...(payload.creativeId ? { creativeId: payload.creativeId } : {}),
    };
    body.signature = mockPublisherSignature(body);
    return panoramaPost("/ingest/impression", body);
  }

  async fetchRevenueBatch(range) {
    const analytics = await panoramaGet("/v1/display/analytics");
    const rows = Array.isArray(analytics?.data?.placements)
      ? analytics.data.placements.map((row) => ({
          channelId: row.placementId,
          revenueMicros: Math.round(Number(row.impressions || 0) * 2500),
          eventType: "impression",
          source: "live",
        }))
      : [];
    if (rows.length > 0) {
      return {
        provider: "panorama",
        range,
        rows,
        source: "live",
      };
    }
    return {
      provider: "panorama",
      range,
      rows: [],
      source: hasPanoramaConfig() ? "fallback" : "mock",
    };
  }
}
