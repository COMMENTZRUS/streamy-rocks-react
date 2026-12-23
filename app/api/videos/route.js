import { NextResponse } from "next/server";
import { z } from "zod";
import { createVideo, getChannelBySlug } from "../../../lib/db/repositories";
import { getSession } from "../../../lib/auth/session";
import { enforceRateLimit } from "../../../lib/rateLimit";
import { isSafeMediaUrl } from "../../../lib/security/url";

const SAFE_STORAGE_KEY_RE = /^[a-zA-Z0-9._/-]{1,512}$/;

const videoSchema = z.object({
  channelSlug: z.string().trim().min(1).max(120),
  title: z.string().trim().min(1, "Title is required").max(200),
  description: z.string().trim().max(5000).optional().default(""),
  storageKey: z.string().trim().min(1, "storageKey is required").max(1024),
  blobUrl: z.string().trim().max(2048).optional().default(""),
});

async function parsePostBody(req) {
  const ct = req.headers.get("content-type") || "";
  if (ct.includes("application/json")) {
    const j = await req.json();
    return {
      channelSlug: String(j?.channelSlug || ""),
      title: String(j?.title || ""),
      description: String(j?.description || ""),
      storageKey: String(j?.storageKey || ""),
      blobUrl: String(j?.blobUrl || ""),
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

function isValidStorageKey(storageKey) {
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(storageKey)) {
    return isSafeMediaUrl(storageKey);
  }
  if (storageKey.includes("..") || storageKey.includes(":")) {
    return false;
  }
  return SAFE_STORAGE_KEY_RE.test(storageKey);
}

export async function POST(req) {
  const rl = await enforceRateLimit(req, { route: "videos_post", limit: 40, windowMs: 60_000 });
  if (!rl.allowed) return rl.response;

  const session = await getSession();
  if (!session?.channelId || !session?.privyUserId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let rawBody;
  try {
    rawBody = await parsePostBody(req);
  } catch {
    return NextResponse.json({ error: "Invalid request body" }, { status: 400 });
  }

  const parsed = videoSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || "Invalid video payload" },
      { status: 400 },
    );
  }
  const body = parsed.data;

  const channelData = await getChannelBySlug(body.channelSlug);
  if (!channelData) {
    return NextResponse.json({ error: "Unknown channel" }, { status: 404 });
  }
  if (channelData.channel.id !== session.channelId) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  if (channelData.channel.status !== "active") {
    return NextResponse.json({ error: "Channel is disabled" }, { status: 403 });
  }

  if (!isValidStorageKey(body.storageKey)) {
    return NextResponse.json(
      { error: "Invalid storageKey. Must be a safe storage path or public https:// media URL." },
      { status: 400 },
    );
  }

  let blobUrl = body.blobUrl;
  if (blobUrl && !isSafeMediaUrl(blobUrl)) {
    return NextResponse.json(
      { error: "Invalid blobUrl. Must be a public https:// media URL." },
      { status: 400 },
    );
  }
  if (!blobUrl && /^https:\/\//i.test(body.storageKey) && isSafeMediaUrl(body.storageKey)) {
    blobUrl = body.storageKey;
  }

  const video = await createVideo({
    channelId: channelData.channel.id,
    title: body.title,
    description: body.description,
    storageKey: body.storageKey,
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
