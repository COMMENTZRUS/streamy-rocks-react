import { NextResponse } from "next/server";
import { z } from "zod";
import { PanoramaAdProvider } from "../../../../lib/ads/panorama";
import { checkRateLimit } from "../../../../lib/security/rateLimit";

const schema = z.object({
  videoId: z.string().min(1),
  channelId: z.string().min(1),
});

export async function POST(req) {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  if (!checkRateLimit(`ad_slot:${ip}`, 60, 60_000)) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }
  const payload = schema.parse(await req.json());
  const provider = new PanoramaAdProvider();
  const slot = await provider.requestAdSlot({
    videoId: payload.videoId,
    channelId: payload.channelId,
  });
  return NextResponse.json({ ok: true, slot });
}
