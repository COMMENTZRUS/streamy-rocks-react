import { NextResponse } from "next/server";
import { generateClientTokenFromReadWriteToken } from "@vercel/blob/client";
import { getSession } from "../../../../lib/auth/session";
import { enforceRateLimit } from "../../../../lib/rateLimit";

const ALLOWED_EXT = /\.(mp4|webm|mov|mkv)$/i;

function maxBytes() {
  const mb = Number(process.env.STREAMY_MAX_UPLOAD_MB || 500);
  if (!Number.isFinite(mb) || mb < 1) return 500 * 1024 * 1024;
  return Math.min(2048, mb) * 1024 * 1024;
}

export async function POST(req) {
  const rl = await enforceRateLimit(req, { route: "upload_sign", limit: 30, windowMs: 60_000 });
  if (!rl.allowed) return rl.response;

  const session = await getSession();
  if (!session?.privyUserId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const body = await req.json().catch(() => ({}));
  const rawName = (body.filename || "video.mp4").replace(/[^a-zA-Z0-9._-]/g, "_");
  if (!ALLOWED_EXT.test(rawName)) {
    return NextResponse.json(
      { error: "Invalid file type. Allowed: .mp4, .webm, .mov, .mkv" },
      { status: 400 },
    );
  }
  const filename = rawName;
  const storageKey = `streamy/${session.channelId}/${Date.now()}_${filename}`;

  const token = process.env.BLOB_READ_WRITE_TOKEN;
  if (token) {
    const clientToken = await generateClientTokenFromReadWriteToken({
      token,
      pathname: storageKey,
      validUntil: Date.now() + 15 * 60 * 1000,
    });
    return NextResponse.json({
      provider: "vercel-blob",
      storageKey,
      clientToken,
      expiresInSeconds: 900,
      maxBytes: maxBytes(),
    });
  }

  return NextResponse.json({
    provider: "mock",
    uploadUrl: `https://example-upload.invalid/${storageKey}`,
    storageKey,
    expiresInSeconds: 900,
    maxBytes: maxBytes(),
    note: "Set BLOB_READ_WRITE_TOKEN to enable Vercel Blob signed client uploads.",
  });
}
