import { NextResponse } from "next/server";
import { z } from "zod";
import { PanoramaAdProvider } from "../../../../lib/ads/panorama";
import { enforceRateLimit } from "../../../../lib/rateLimit";

const schema = z.object({
  videoId: z.string().min(1),
  channelId: z.string().min(1),
});

export async function POST(req) {
  const rl = await enforceRateLimit(req, { route: "ad_slot", limit: 60, windowMs: 60_000 });
  if (!rl.allowed) return rl.response;
  const payload = schema.parse(await req.json());
  const provider = new PanoramaAdProvider();
  const slot = await provider.requestAdSlot({
    videoId: payload.videoId,
    channelId: payload.channelId,
  });
  return NextResponse.json({ ok: true, slot });
}
