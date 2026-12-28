import { NextResponse } from "next/server";
import { generateClientTokenFromReadWriteToken } from "@vercel/blob/client";
import { getSession } from "../../../../lib/auth/session";
import { getSessionChannel } from "../../../../lib/db/repositories";
import { enforceRateLimit } from "../../../../lib/rateLimit";
import {
  ALLOWED_VIDEO_CONTENT_TYPES,
  ALLOWED_VIDEO_EXTENSIONS_RE,
  buildBlobClientTokenOptions,
  buildR2PublicUrl,
  createBunnyStreamUpload,
  createCloudflareStreamUpload,
  getMaxUploadBytes,
  resolveVideoUploadProvider,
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
  const title = String(body?.title || filename).trim().slice(0, 180);
  const storageKey = `streamy/${session.channelId}/${Date.now()}_${filename}`;
  const maxBytes = getMaxUploadBytes();
  const provider = resolveVideoUploadProvider();

  if (provider === "bunny-stream") {
    try {
      const signed = await createBunnyStreamUpload({ title });
      return NextResponse.json(signed);
    } catch (err) {
      return NextResponse.json(
        { error: err?.message || "Failed to initialize Bunny Stream upload" },
        { status: 502 },
      );
    }
  }

  if (provider === "cloudflare-stream") {
    try {
      const signed = await createCloudflareStreamUpload({});
      return NextResponse.json(signed);
    } catch (err) {
      return NextResponse.json(
        { error: err?.message || "Failed to initialize Cloudflare Stream upload" },
        { status: 502 },
      );
    }
  }

  if (provider === "cloudflare-r2") {
    const r2Key = `r2/${storageKey}`;
    const r2Base = process.env.CLOUDFLARE_R2_PUBLIC_BASE_URL || process.env.NEXT_PUBLIC_VIDEO_CDN_BASE_URL;
    return NextResponse.json({
      provider: "cloudflare-r2",
      storageKey: r2Key,
      uploadUrl: `${String(process.env.CLOUDFLARE_R2_UPLOAD_ENDPOINT).replace(/\/+$/, "")}/${storageKey}`,
      playbackUrl: buildR2PublicUrl(r2Key, r2Base),
      expiresInSeconds: 900,
      maxBytes,
      allowedContentTypes: ALLOWED_VIDEO_CONTENT_TYPES,
    });
  }

  // Explicit legacy fallback ONLY when neither Bunny Stream nor Cloudflare Stream/R2 is configured
  const token = process.env.BLOB_READ_WRITE_TOKEN;
  if (provider === "vercel-blob" && token) {
    const clientToken = await generateClientTokenFromReadWriteToken(
      buildBlobClientTokenOptions({ token, storageKey }),
    );
    return NextResponse.json({
      provider: "vercel-blob",
      legacyFallback: true,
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
    note:
      "Configure BUNNY_STREAM_LIBRARY_ID + BUNNY_STREAM_API_KEY + BUNNY_STREAM_CDN_HOSTNAME " +
      "(or CLOUDFLARE_ACCOUNT_ID + CLOUDFLARE_STREAM_API_TOKEN) for HLS ABR video delivery. " +
      "BLOB_READ_WRITE_TOKEN is retained as a legacy fallback only.",
  });
}
