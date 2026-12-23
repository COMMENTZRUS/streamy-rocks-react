import { NextResponse } from "next/server";
import { z } from "zod";
import { getSession } from "../../../../lib/auth/session";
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

function getGraphConfig() {
  return {
    baseUrl: String(process.env.STREAMY_GRAPH_API_URL || "").trim().replace(/\/+$/, ""),
    apiKey: String(process.env.STREAMY_SERVICE_API_KEY || "").trim(),
  };
}

export async function GET() {
  const session = await getSession();
  const profile = await getSessionChannel(session?.privyUserId);
  const userId = profile.channel.ownerUserId || profile.channel.id;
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
  const profile = await getSessionChannel(session?.privyUserId);
  const userId = profile.channel.ownerUserId || profile.channel.id;

  const body = await req.json();
  const parsed = confirmSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { ok: false, error: parsed.error.issues[0]?.message || "Invalid activation code" },
      { status: 400 }
    );
  }

  const userCode = parsed.data.userCode.toUpperCase();
  const { baseUrl, apiKey } = getGraphConfig();

  if (baseUrl) {
    try {
      const res = await fetch(`${baseUrl}/devices/pair/confirm`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...(apiKey ? { "x-streamy-key": apiKey } : {}),
        },
        body: JSON.stringify({ userCode, userId }),
      });
      const json = await res.json();
      if (!res.ok) {
        return NextResponse.json(
          { ok: false, error: json?.error || "Pairing confirmation failed" },
          { status: res.status }
        );
      }
      const paired = json.data;
      const list = localDevices.get(userId) || [];
      if (!list.some((d) => d.deviceId === paired.deviceId)) {
        list.unshift({
          deviceId: paired.deviceId,
          deviceName: paired.deviceName || "Streamy Stick",
          pairedAt: new Date().toISOString(),
        });
        localDevices.set(userId, list);
      }
      return NextResponse.json({ ok: true, device: paired, synced: true });
    } catch (err) {
      return NextResponse.json(
        { ok: false, error: err?.message || "Could not reach Streamy TV activation server" },
        { status: 502 }
      );
    }
  }

  // Standalone fallback when STREAMY_GRAPH_API_URL is unset
  const fallbackDevice = {
    deviceId: `stick-${userCode.replace(/[^A-Z0-9]/g, "").toLowerCase()}`,
    deviceName: "Streamy HDMI Stick",
    userId,
    status: "approved",
    pairedAt: new Date().toISOString(),
  };
  const list = localDevices.get(userId) || [];
  list.unshift(fallbackDevice);
  localDevices.set(userId, list);

  return NextResponse.json({ ok: true, device: fallbackDevice, synced: false });
}
