import { NextResponse, after } from "next/server";
import { z } from "zod";
import { PanoramaAdProvider, schedulePanoramaForward } from "../../../lib/ads/panorama";
import { recordAdEvent } from "../../../lib/db/repositories";
import { validatePlaybackEvent } from "../../../src/lib/streamyContracts";
import { enforceRateLimit, hashClientIp } from "../../../lib/rateLimit";

const schema = z.object({
  videoId: z.string().trim().min(1).max(128),
  channelId: z.string().trim().min(1).max(128),
  eventType: z.enum(["impression", "click", "viewability", "start", "quartile", "complete"]),
  viewerSession: z.string().trim().max(128).optional().default(""),
  decisionId: z.string().trim().max(128).optional(),
  creativeId: z.string().trim().max(128).optional(),
});

export async function POST(req) {
  const rl = await enforceRateLimit(req, { route: "ad_events", limit: 120, windowMs: 60_000 });
  if (!rl.allowed) return rl.response;

  let rawBody;
  try {
    rawBody = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload" }, { status: 400 });
  }

  const parsed = schema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || "Invalid ad event payload" },
      { status: 400 },
    );
  }
  const payload = parsed.data;
  const idempotencyKey = req.headers.get("x-idempotency-key") || null;

  const contractCheck = validatePlaybackEvent({
    eventId: crypto.randomUUID(),
    type: payload.eventType,
    slotId: `slot_${payload.videoId}`,
    campaignId: "panorama-campaign-demo",
  });
  if (!contractCheck.valid) {
    return NextResponse.json(
      { error: "Contract validation failed", details: contractCheck.errors },
      { status: 400 },
    );
  }

  // Never trust client-supplied revenueMicros; verified revenue arrives via Panorama batch settlement/reconciliation.
  const record = await recordAdEvent({
    videoId: payload.videoId,
    channelId: payload.channelId,
    eventType: payload.eventType,
    viewerSession: payload.viewerSession,
    revenueMicros: 0,
    idempotencyKey,
    ipHash: hashClientIp(rl.ip),
    userAgent: (req.headers.get("user-agent") || "").slice(0, 512),
  });

  // Forward impressions/completions to Panorama asynchronously so the player/request never blocks on upstream latency.
  let forwarded = "skipped";
  if (!record?.duplicate && (payload.eventType === "impression" || payload.eventType === "complete")) {
    const provider = new PanoramaAdProvider();
    const task =
      payload.eventType === "impression"
        ? () => provider.reportImpression(payload)
        : () => provider.reportCompletion(payload);
    schedulePanoramaForward(task, { afterFn: after });
    forwarded = "queued";
  }

  return NextResponse.json({
    ok: true,
    duplicate: Boolean(record?.duplicate),
    forwarded,
  });
}
