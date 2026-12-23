import { NextResponse } from "next/server";
import { generateClientTokenFromReadWriteToken } from "@vercel/blob/client";
import { getSession } from "../../../../lib/auth/session";
import { getSessionChannel } from "../../../../lib/db/repositories";
import { enforceRateLimit } from "../../../../lib/rateLimit";
import {
  ALLOWED_VIDEO_CONTENT_TYPES,
  ALLOWED_VIDEO_EXTENSIONS_RE,
  buildBlobClientTokenOptions,
  getMaxUploadBytes,
} from "../../../../lib/video/upload";

export async function POST(req) {
  const rl = await enforceRateLimit(req, { route: "upload_sign", limit: 30, windowMs: 60_000 });
  if (!rl.allowed) return rl.response;

  const session = await getSession();
  if (!session?.privyUserId || !session?.channelId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const profile = await getSessionChannel(session.privyUserId);
  if (!profile?.channel) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (profile.channel.status !== "active") {
    return NextResponse.json({ error: "Channel is disabled" }, { status: 403 });
  }

  const body = await req.json().catch(() => ({}));
  const rawName = String(body?.filename || "video.mp4")
    .slice(0, 180)
    .replace(/[^a-zA-Z0-9._-]/g, "_");
  if (!ALLOWED_VIDEO_EXTENSIONS_RE.test(rawName)) {
    return NextResponse.json(
      { error: "Invalid file type. Allowed: .mp4, .webm, .mov, .mkv" },
      { status: 400 },
    );
  }
  const filename = rawName;
  const storageKey = `streamy/${session.channelId}/${Date.now()}_${filename}`;
  const maxBytes = getMaxUploadBytes();

  const token = process.env.BLOB_READ_WRITE_TOKEN;
  if (token) {
    const clientToken = await generateClientTokenFromReadWriteToken(
      buildBlobClientTokenOptions({ token, storageKey }),
    );
    return NextResponse.json({
      provider: "vercel-blob",
      storageKey,
      clientToken,
      expiresInSeconds: 900,
      maxBytes,
      allowedContentTypes: ALLOWED_VIDEO_CONTENT_TYPES,
    });
  }

  return NextResponse.json({
    provider: "mock",
    uploadUrl: `https://example-upload.invalid/${storageKey}`,
    storageKey,
    expiresInSeconds: 900,
    maxBytes,
    allowedContentTypes: ALLOWED_VIDEO_CONTENT_TYPES,
    note: "Set BLOB_READ_WRITE_TOKEN to enable Vercel Blob signed client uploads.",
  });
}
