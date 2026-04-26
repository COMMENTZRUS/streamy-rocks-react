import { AdProvider } from "./provider";

function hasPanoramaConfig() {
  return Boolean(process.env.PANORAMA_API_BASE_URL && process.env.PANORAMA_API_KEY);
}

async function panoramaFetch(path, payload) {
  const base = process.env.PANORAMA_API_BASE_URL;
  const apiKey = process.env.PANORAMA_API_KEY;
  if (!base || !apiKey) {
    return null;
  }
  try {
    const res = await fetch(`${base}${path}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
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

export class PanoramaAdProvider extends AdProvider {
  async requestAdSlot(context) {
    const live = await panoramaFetch("/ad-slot", context);
    if (live?.adId) {
      return {
        provider: "panorama",
        adId: live.adId,
        campaignId: live.campaignId || "panorama-campaign-live",
        cpmMicros: Number(live.cpmMicros || 0),
        source: "live",
      };
    }
    return {
      provider: "panorama",
      adId: `ad_${context.videoId}_${Date.now()}`,
      campaignId: "panorama-campaign-demo",
      cpmMicros: 2500000,
      source: hasPanoramaConfig() ? "fallback" : "mock",
    };
  }

  async reportImpression(payload) {
    const live = await panoramaFetch("/events/impression", payload);
    if (live) return { accepted: true, source: "live", ...live };
    return { accepted: true, ...payload };
  }

  async reportCompletion(payload) {
    const live = await panoramaFetch("/events/completion", payload);
    if (live) return { accepted: true, source: "live", ...live };
    return { accepted: true, ...payload };
  }

  async fetchRevenueBatch(range) {
    const live = await panoramaFetch("/revenue/batch", range);
    if (live && Array.isArray(live.rows)) {
      return {
        provider: "panorama",
        range,
        rows: live.rows.map((row) => ({
          channelId: row.channelId,
          revenueMicros: Number(row.revenueMicros || 0),
          eventType: row.eventType || "impression",
          source: "live",
        })),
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
