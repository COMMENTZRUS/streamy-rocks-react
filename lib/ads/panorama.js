import crypto, { randomUUID } from "node:crypto";
import { AdProvider } from "./provider.js";
import {
  getPanoramaApiBaseUrl,
  getPanoramaIngestionSecret,
  getPanoramaPublisherId,
  getPanoramaServiceToken,
} from "../config/panorama.js";

function panoramaBaseUrl() {
  return getPanoramaApiBaseUrl();
}

function hasPanoramaConfig() {
  return Boolean(panoramaBaseUrl());
}

function displayAuthHeaders() {
  const headers = {};
  const apiKey = String(process.env.PANORAMA_API_KEY || "").trim();
  if (apiKey) {
    headers.Authorization = `Bearer ${apiKey}`;
    headers["X-Panorama-Display-Key"] = apiKey;
  }
  const serviceToken = getPanoramaServiceToken();
  if (serviceToken) {
    headers["x-panorama-service-token"] = serviceToken;
  }
  return headers;
}

function stableStringify(value) {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((v) => stableStringify(v)).join(",")}]`;
  const keys = Object.keys(value).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(value[k])}`).join(",")}}`;
}

/**
 * Standard 64-hex HMAC-SHA256 publisher signature using the dedicated ingestion secret.
 * Returns null if no signing secret is configured so we never forge mock signatures.
 */
export function signPublisherPayload(body, secretOverride) {
  const secret = String(secretOverride ?? getPanoramaIngestionSecret()).trim();
  if (!secret) return null;
  const { signature: _sig, ...rest } = body;
  const canonical = stableStringify(rest);
  return crypto.createHmac("sha256", secret).update(canonical, "utf8").digest("hex");
}

function placementConfig(context = {}) {
  const placementId =
    String(context.placementId || process.env.PANORAMA_PLACEMENT_ID || "").trim() ||
    "demo-video-preroll-streamy";
  const publisherId = getPanoramaPublisherId(context.publisherId);
  return { placementId, publisherId };
}

export const DEFAULT_PANORAMA_FETCH_TIMEOUT_MS = 4000;
const MAX_PENDING_BACKGROUND_FORWARDS = 200;
let activeBackgroundForwards = 0;

export function getPanoramaFetchTimeoutMs(env = process.env) {
  const parsed = Number(env?.PANORAMA_FETCH_TIMEOUT_MS);
  if (!Number.isFinite(parsed) || parsed < 100) return DEFAULT_PANORAMA_FETCH_TIMEOUT_MS;
  return Math.min(30_000, Math.floor(parsed));
}

/**
 * Schedules a non-blocking Panorama forwarding task using Next.js `after()` when available,
 * with a bounded fire-and-forget fallback when invoked outside a Next.js request scope.
 */
export function schedulePanoramaForward(taskFn, { afterFn, onError } = {}) {
  const runSafe = () => {
    if (activeBackgroundForwards >= MAX_PENDING_BACKGROUND_FORWARDS) {
      return Promise.resolve();
    }
    activeBackgroundForwards += 1;
    return Promise.resolve()
      .then(() => taskFn())
      .catch((err) => {
        if (typeof onError === "function") {
          onError(err);
        } else if (process.env.NODE_ENV !== "test") {
          console.warn("[panorama] Background ad-event forward failed:", err?.message || err);
        }
      })
      .finally(() => {
        activeBackgroundForwards = Math.max(0, activeBackgroundForwards - 1);
      });
  };

  if (typeof afterFn === "function") {
    try {
      afterFn(() => runSafe());
      return { scheduled: true, mode: "after" };
    } catch {
      // `after()` throws when called outside Next.js request AsyncLocalStorage (e.g. unit tests)
    }
  }

  void runSafe();
  return { scheduled: true, mode: "background" };
}

async function panoramaGet(path) {
  const base = panoramaBaseUrl();
  if (!base) return null;
  try {
    const res = await fetch(`${base}${path}`, {
      method: "GET",
      headers: displayAuthHeaders(),
      cache: "no-store",
      signal: AbortSignal.timeout(getPanoramaFetchTimeoutMs()),
    });
    if (res.status === 204 || !res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

async function panoramaPost(path, payload, extraHeaders = {}) {
  const base = panoramaBaseUrl();
  if (!base) return null;
  try {
    const res = await fetch(`${base}${path}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...displayAuthHeaders(),
        ...extraHeaders,
        ...(payload?.correlationId
          ? { "x-ecosystem-correlation-id": String(payload.correlationId) }
          : {}),
      },
      body: JSON.stringify(payload),
      cache: "no-store",
      signal: AbortSignal.timeout(getPanoramaFetchTimeoutMs()),
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

function newEventId(prefix) {
  return `${prefix}_${Date.now().toString(36)}_${randomUUID().slice(0, 8)}`;
}

function extractRevenueMicros(row) {
  if (row?.revenueMicros !== undefined && row?.revenueMicros !== null) {
    return Math.max(0, Math.round(Number(row.revenueMicros) || 0));
  }
  if (row?.grossMicros !== undefined && row?.grossMicros !== null) {
    return Math.max(0, Math.round(Number(row.grossMicros) || 0));
  }
  if (row?.revenueUsd !== undefined && row?.revenueUsd !== null) {
    return Math.max(0, Math.round(Number(row.revenueUsd) * 1_000_000));
  }
  return Math.max(0, Math.round(Number(row?.impressions || 0) * 2500));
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
        `/v1/creator-videos/by-external/streamy/${encodeURIComponent(context.videoId)}/playback`,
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
    const correlationId = String(payload.correlationId || payload.sessionId || randomUUID());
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
    const signature = signPublisherPayload(body);
    if (!signature) {
      if (process.env.NODE_ENV === "production") {
        console.warn("[panorama] Missing PANORAMA_PUBLISHER_SECRET; skipping unsigned ingest.");
      }
      return null;
    }
    body.signature = signature;
    return panoramaPost("/ingest/impression", body);
  }

  async fetchRevenueBatch(range) {
    const query = new URLSearchParams();
    if (range?.channelId) query.set("channelId", String(range.channelId));
    if (range?.from) query.set("from", String(range.from));
    if (range?.to) query.set("to", String(range.to));
    const qs = query.toString();
    const analytics = await panoramaGet(`/v1/display/analytics${qs ? `?${qs}` : ""}`);

    const sourceList = Array.isArray(analytics?.data?.channels)
      ? analytics.data.channels
      : Array.isArray(analytics?.data?.placements)
        ? analytics.data.placements
        : [];

    const rows = sourceList.map((row) => ({
      channelId: String(row.channelId || row.externalChannelId || row.placementId || ""),
      placementId: row.placementId || null,
      revenueMicros: extractRevenueMicros(row),
      eventType: "impression",
      source: "live",
    }));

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
