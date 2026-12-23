import { NextResponse } from "next/server";
import { z } from "zod";
import { getSession } from "../../../lib/auth/session";
import { addVideoToChannel, getSessionChannel, getVideoById } from "../../../lib/db/repositories";
import { enforceRateLimit } from "../../../lib/rateLimit";

const schema = z.object({
  videoId: z.string().trim().min(1).max(128),
  action: z.enum(["save", "like"]),
});

export async function POST(req) {
  const rl = await enforceRateLimit(req, { route: "channel_items", limit: 90, windowMs: 60_000 });
  if (!rl.allowed) return rl.response;
  const session = await getSession();
  if (!session?.privyUserId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let raw;
  try {
    raw = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload" }, { status: 400 });
  }

  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || "Invalid channel item payload" },
      { status: 400 },
    );
  }
  const payload = parsed.data;

  const profile = await getSessionChannel(session.privyUserId);
  if (!profile?.channel) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (profile.channel.status !== "active") {
    return NextResponse.json({ error: "Channel is disabled" }, { status: 403 });
  }

  const videoData = await getVideoById(payload.videoId);
  if (!videoData || (videoData.channel && videoData.channel.status !== "active")) {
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
