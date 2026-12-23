import { NextResponse } from "next/server";
import { z } from "zod";
import { getSession } from "../../../lib/auth/session";
import { addVideoToChannel, getSessionChannel, getVideoById } from "../../../lib/db/repositories";
import { enforceRateLimit } from "../../../lib/rateLimit";

const schema = z.object({
  videoId: z.string().min(1),
  action: z.enum(["save", "like"]),
});

export async function POST(req) {
  const rl = await enforceRateLimit(req, { route: "channel_items", limit: 90, windowMs: 60_000 });
  if (!rl.allowed) return rl.response;
  const session = await getSession();
  if (!session?.privyUserId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const payload = schema.parse(await req.json());
  const profile = await getSessionChannel(session.privyUserId);
  const videoData = await getVideoById(payload.videoId);
  if (!videoData) {
    return NextResponse.json({ error: "Video not found" }, { status: 404 });
  }

  const itemType = payload.action === "save" ? "saved_reference" : "liked_reference";
  const item = await addVideoToChannel({
    channelId: profile.channel.id,
    videoId: payload.videoId,
    itemType,
    sourceChannelId: videoData.channel?.id || "",
    note: payload.action,
  });
  return NextResponse.json({ ok: true, item });
}
