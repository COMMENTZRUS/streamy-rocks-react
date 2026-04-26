import { NextResponse } from "next/server";
import { z } from "zod";
import { PanoramaAdProvider } from "../../../lib/ads/panorama";
import { recordAdEvent } from "../../../lib/db/repositories";
import { validatePlaybackEvent } from "../../../src/lib/streamyContracts";
import { checkRateLimit } from "../../../lib/security/rateLimit";

const schema = z.object({
  videoId: z.string().min(1),
  channelId: z.string().min(1),
  eventType: z.enum(["impression", "click", "viewability", "start", "quartile", "complete"]),
  revenueMicros: z.number().int().nonnegative().default(0),
  viewerSession: z.string().default(""),
});

export async function POST(req) {
  const payload = schema.parse(await req.json());
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  if (!checkRateLimit(`ad_events:${ip}`, 120, 60_000)) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }
  const idempotencyKey = req.headers.get("x-idempotency-key") || null;
  if (Number(payload.revenueMicros || 0) > 5_000_000) {
    return NextResponse.json({ error: "Revenue exceeds safety threshold." }, { status: 400 });
  }

  const contractCheck = validatePlaybackEvent({
    eventId: crypto.randomUUID(),
    type: payload.eventType,
    slotId: `slot_${payload.videoId}`,
    campaignId: "panorama-campaign-demo",
  });
  if (!contractCheck.valid) {
    return NextResponse.json({ error: "Contract validation failed", details: contractCheck.errors }, { status: 400 });
  }

  const provider = new PanoramaAdProvider();
  if (payload.eventType === "impression") {
    await provider.reportImpression(payload);
  }
  if (payload.eventType === "complete") {
    await provider.reportCompletion(payload);
  }

  const record = await recordAdEvent({
    ...payload,
    idempotencyKey,
    ipHash: ip,
    userAgent: req.headers.get("user-agent") || "",
  });
  return NextResponse.json({ ok: true, duplicate: Boolean(record?.duplicate) });
}
