import { NextResponse } from "next/server";
import { z } from "zod";
import { PanoramaAdProvider } from "../../../../lib/ads/panorama";
import { enforceRateLimit } from "../../../../lib/rateLimit";

const schema = z.object({
  videoId: z.string().trim().min(1).max(128),
  channelId: z.string().trim().min(1).max(128),
});

export async function POST(req) {
  const rl = await enforceRateLimit(req, { route: "ad_slot", limit: 60, windowMs: 60_000 });
  if (!rl.allowed) return rl.response;

  let raw;
  try {
    raw = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload" }, { status: 400 });
  }

  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || "Invalid ad slot request" },
      { status: 400 },
    );
  }
  const payload = parsed.data;
  const provider = new PanoramaAdProvider();
  const slot = await provider.requestAdSlot({
    videoId: payload.videoId,
    channelId: payload.channelId,
  });
  return NextResponse.json({ ok: true, slot });
}
