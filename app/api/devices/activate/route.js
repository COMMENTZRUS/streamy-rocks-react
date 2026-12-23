import { NextResponse } from "next/server";
import { z } from "zod";
import { getSession } from "../../../../lib/auth/session";
import { buildServiceAuthHeaders } from "../../../../lib/auth/serviceJwt";
import { getSessionChannel } from "../../../../lib/db/repositories";
import { enforceRateLimit } from "../../../../lib/rateLimit";

const localDevices = globalThis.__streamyPairedDevices || new Map();
globalThis.__streamyPairedDevices = localDevices;

const confirmSchema = z.object({
  userCode: z
    .string()
    .trim()
    .min(6, "Enter the 6-character code shown on your TV")
    .max(12),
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
  const rl = await enforceRateLimit(req, { route: "devices_activate_get", limit: 60, windowMs: 60_000 });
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
  return NextResponse.json({
    ok: true,
    userId,
    devices: localDevices.get(userId) || [],
  });
}

export async function POST(req) {
  const rl = await enforceRateLimit(req, { route: "devices_activate", limit: 20, windowMs: 60_000 });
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

  const parsed = confirmSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { ok: false, error: parsed.error.issues[0]?.message || "Invalid activation code" },
      { status: 400 },
    );
  }

  const userCode = parsed.data.userCode.toUpperCase();
  const baseUrl = getGraphBaseUrl();

  if (baseUrl) {
    try {
      const res = await fetch(`${baseUrl}/devices/pair/confirm`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...buildServiceAuthHeaders({ scope: ["internal:write", "internal:read"] }),
        },
        body: JSON.stringify({ userCode, userId }),
      });
      const json = await res.json();
      if (!res.ok) {
        return NextResponse.json(
          { ok: false, error: json?.error || "Pairing confirmation failed" },
          { status: res.status },
        );
      }
      const paired = json.data;
      const list = localDevices.get(userId) || [];
      if (!list.some((d) => d.deviceId === paired.deviceId)) {
        list.unshift({
          deviceId: paired.deviceId,
          deviceName: paired.deviceName || "Streamy Stick",
          ownerUserId: userId,
          pairedAt: new Date().toISOString(),
        });
        localDevices.set(userId, list);
      }
      return NextResponse.json({ ok: true, device: paired, synced: true });
    } catch (err) {
      return NextResponse.json(
        { ok: false, error: err?.message || "Could not reach Streamy TV activation server" },
        { status: 502 },
      );
    }
  }

  // Standalone fallback when STREAMY_GRAPH_API_URL is unset
  const fallbackDevice = {
    deviceId: `stick-${userCode.replace(/[^A-Z0-9]/g, "").toLowerCase()}`,
    deviceName: "Streamy HDMI Stick",
    userId,
    ownerUserId: userId,
    status: "approved",
    pairedAt: new Date().toISOString(),
  };
  const list = localDevices.get(userId) || [];
  if (!list.some((d) => d.deviceId === fallbackDevice.deviceId)) {
    list.unshift(fallbackDevice);
    localDevices.set(userId, list);
  }

  return NextResponse.json({ ok: true, device: fallbackDevice, synced: false });
}
