import { NextResponse } from "next/server";
import { z } from "zod";
import { getSession } from "../../../../lib/auth/session";
import { isStreamyAdmin } from "../../../../lib/auth/admin";
import { buildServiceAuthHeaders } from "../../../../lib/auth/serviceJwt";
import {
  enqueueDeviceCast,
  getSessionChannel,
  listDeviceCastQueue,
  userOwnsPairedDevice,
} from "../../../../lib/db/repositories";
import { enforceRateLimit } from "../../../../lib/rateLimit";
import { isSafePublicHttpsUrl } from "../../../../lib/security/url";

const castSchema = z.object({
  deviceId: z.string().trim().min(3).max(128),
  videoId: z.string().trim().min(1).max(128),
  title: z.string().trim().max(256).optional().default("Cast Video"),
  uri: z
    .string()
    .trim()
    .max(2048)
    .refine(
      (u) => isSafePublicHttpsUrl(u),
      "uri must be a valid public https:// media URL",
    ),
  captionUri: z
    .string()
    .trim()
    .max(2048)
    .refine(
      (u) => !u || isSafePublicHttpsUrl(u),
      "captionUri must be a valid public https:// URL",
    )
    .optional()
    .nullable(),
  startPositionMs: z.coerce.number().int().nonnegative().optional().default(0),
});

function getGraphBaseUrl() {
  return String(process.env.STREAMY_GRAPH_API_URL || "").trim().replace(/\/+$/, "");
}

function resolveProfileUserId(profile) {
  return (
    profile?.channel?.ownerUserId ||
    profile?.channel?.owner_user_id ||
    profile?.user?.id ||
    profile?.channel?.id ||
    ""
  );
}

export async function GET(req) {
  const rl = await enforceRateLimit(req, { route: "devices_cast_get", limit: 60, windowMs: 60_000 });
  if (!rl.allowed) return rl.response;

  const session = await getSession();
  if (!session?.privyUserId || !session?.channelId) {
    return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  }
  const profile = await getSessionChannel(session.privyUserId);
  if (!profile?.channel) {
    return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  }
  const userId = resolveProfileUserId(profile);
  const { searchParams } = new URL(req.url);
  const deviceId = String(searchParams.get("deviceId") || "").trim();
  if (!deviceId) {
    return NextResponse.json({ ok: false, error: "deviceId is required" }, { status: 400 });
  }
  const ownsDevice = await userOwnsPairedDevice(userId, deviceId);
  if (!ownsDevice && !isStreamyAdmin(session.privyUserId)) {
    return NextResponse.json(
      { ok: false, error: "Forbidden: device is not paired to your account" },
      { status: 403 },
    );
  }
  const queue = await listDeviceCastQueue(deviceId);
  return NextResponse.json({ ok: true, deviceId, queue });
}

export async function POST(req) {
  const rl = await enforceRateLimit(req, { route: "devices_cast", limit: 60, windowMs: 60_000 });
  if (!rl.allowed) return rl.response;

  const session = await getSession();
  if (!session?.privyUserId || !session?.channelId) {
    return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  }
  const profile = await getSessionChannel(session.privyUserId);
  if (!profile?.channel) {
    return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  }
  const userId = resolveProfileUserId(profile);

  let body;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON payload" }, { status: 400 });
  }

  const parsed = castSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { ok: false, error: parsed.error.issues[0]?.message || "Invalid cast payload" },
      { status: 400 },
    );
  }

  const data = parsed.data;
  const ownsDevice = await userOwnsPairedDevice(userId, data.deviceId);
  if (!ownsDevice && !isStreamyAdmin(session.privyUserId)) {
    return NextResponse.json(
      { ok: false, error: "Forbidden: device is not paired to your account" },
      { status: 403 },
    );
  }

  const baseUrl = getGraphBaseUrl();
  if (baseUrl) {
    try {
      const res = await fetch(`${baseUrl}/devices/${encodeURIComponent(data.deviceId)}/cast`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...buildServiceAuthHeaders({ scope: ["internal:write", "internal:read"] }),
        },
        body: JSON.stringify({
          videoId: data.videoId,
          title: data.title,
          uri: data.uri,
          captionUri: data.captionUri || null,
          startPositionMs: data.startPositionMs,
          requestedBy: userId,
          ownerUserId: userId,
        }),
        signal: AbortSignal.timeout(5000),
      });
      const json = await res.json();
      if (!res.ok) {
        return NextResponse.json(
          { ok: false, error: json?.error || "Cast failed" },
          { status: res.status },
        );
      }
      return NextResponse.json({ ok: true, cast: json.data, synced: true });
    } catch (err) {
      return NextResponse.json(
        { ok: false, error: err?.message || "Failed to reach Streamy TV service" },
        { status: 502 },
      );
    }
  }

  const persisted = await enqueueDeviceCast({
    deviceId: data.deviceId,
    ownerUserId: userId,
    videoId: data.videoId,
    title: data.title,
    uri: data.uri,
    captionUri: data.captionUri || null,
    startPositionMs: data.startPositionMs,
  });

  return NextResponse.json({
    ok: true,
    cast: persisted,
    synced: false,
  });
}
