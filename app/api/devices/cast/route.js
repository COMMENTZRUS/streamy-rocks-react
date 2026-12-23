import { NextResponse } from "next/server";
import { z } from "zod";
import { getSession } from "../../../../lib/auth/session";
import { getSessionChannel } from "../../../../lib/db/repositories";
import { enforceRateLimit } from "../../../../lib/rateLimit";

const castSchema = z.object({
  deviceId: z.string().trim().min(3).max(128),
  videoId: z.string().trim().min(1).max(128),
  title: z.string().max(256).optional().default("Cast Video"),
  uri: z.string().url(),
  captionUri: z.string().url().optional().nullable(),
  startPositionMs: z.coerce.number().int().nonnegative().optional().default(0),
});

function getGraphConfig() {
  return {
    baseUrl: String(process.env.STREAMY_GRAPH_API_URL || "").trim().replace(/\/+$/, ""),
    apiKey: String(process.env.STREAMY_SERVICE_API_KEY || "").trim(),
  };
}

export async function POST(req) {
  const rl = await enforceRateLimit(req, { route: "devices_cast", limit: 60, windowMs: 60_000 });
  if (!rl.allowed) return rl.response;

  const session = await getSession();
  const profile = await getSessionChannel(session?.privyUserId);
  const requestedBy = profile.channel.ownerUserId || profile.channel.id;

  const body = await req.json();
  const parsed = castSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { ok: false, error: parsed.error.issues[0]?.message || "Invalid cast payload" },
      { status: 400 }
    );
  }

  const data = parsed.data;
  const { baseUrl, apiKey } = getGraphConfig();

  if (baseUrl) {
    try {
      const res = await fetch(`${baseUrl}/devices/${encodeURIComponent(data.deviceId)}/cast`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...(apiKey ? { "x-streamy-key": apiKey } : {}),
        },
        body: JSON.stringify({
          videoId: data.videoId,
          title: data.title,
          uri: data.uri,
          captionUri: data.captionUri || null,
          startPositionMs: data.startPositionMs,
          requestedBy,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        return NextResponse.json({ ok: false, error: json?.error || "Cast failed" }, { status: res.status });
      }
      return NextResponse.json({ ok: true, cast: json.data, synced: true });
    } catch (err) {
      return NextResponse.json(
        { ok: false, error: err?.message || "Failed to reach Streamy TV service" },
        { status: 502 }
      );
    }
  }

  return NextResponse.json({
    ok: true,
    cast: { ...data, requestedBy, queuedAt: new Date().toISOString() },
    synced: false,
  });
}
