import { NextResponse } from "next/server";
import { createVideo, getChannelBySlug } from "../../../lib/db/repositories";
import { getSession } from "../../../lib/auth/session";
import { checkRateLimit } from "../../../lib/security/rateLimit";

async function parsePostBody(req) {
  const ct = req.headers.get("content-type") || "";
  if (ct.includes("application/json")) {
    const j = await req.json();
    return {
      channelSlug: String(j.channelSlug || ""),
      title: String(j.title || ""),
      description: String(j.description || ""),
      storageKey: String(j.storageKey || ""),
      blobUrl: String(j.blobUrl || ""),
    };
  }
  const data = await req.formData();
  return {
    channelSlug: String(data.get("channelSlug") || ""),
    title: String(data.get("title") || ""),
    description: String(data.get("description") || ""),
    storageKey: String(data.get("storageKey") || ""),
    blobUrl: String(data.get("blobUrl") || ""),
  };
}

export async function POST(req) {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  if (!checkRateLimit(`videos_post:${ip}`, 40, 60_000)) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }

  const session = await getSession();
  if (!session?.channelId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = await parsePostBody(req);
  const channelData = await getChannelBySlug(body.channelSlug);
  if (!channelData) {
    return NextResponse.json({ error: "Unknown channel" }, { status: 404 });
  }
  if (channelData.channel.id !== session.channelId) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  if (!body.title.trim() || !body.storageKey.trim()) {
    return NextResponse.json({ error: "title and storageKey required" }, { status: 400 });
  }

  let blobUrl = body.blobUrl.trim();
  const storageKey = body.storageKey.trim();
  if (!blobUrl && /^https?:\/\//i.test(storageKey)) {
    blobUrl = storageKey;
  }

  const video = await createVideo({
    channelId: channelData.channel.id,
    title: body.title.trim(),
    description: body.description.trim(),
    storageKey,
    blobUrl,
  });

  const wantsJson =
    (req.headers.get("accept") || "").includes("application/json") ||
    (req.headers.get("content-type") || "").includes("application/json");
  if (wantsJson) {
    return NextResponse.json({ ok: true, videoId: video.id });
  }
  return NextResponse.redirect(new URL(`/watch/${video.id}`, req.url));
}
