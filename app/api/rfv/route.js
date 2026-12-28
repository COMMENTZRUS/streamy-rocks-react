import { NextResponse } from "next/server";
import { z } from "zod";
import { getSession } from "../../../lib/auth/session";
import { getSessionChannel } from "../../../lib/db/repositories";
import { isClaimableSolanaWallet } from "../../../lib/revenue/splitter";
import { getPanoramaApiBaseUrl, getPanoramaServiceToken } from "../../../lib/config/panorama";
import { getPanoramaFetchTimeoutMs } from "../../../lib/ads/panorama";
import { enforceRateLimit } from "../../../lib/rateLimit";
import { isSafePublicHttpsUrl } from "../../../lib/security/url";

const SEEDED_RFVS = [
  {
    id: "rfv_streamy_livingroom_seed",
    brandName: "Streamy Launch Partners",
    title: "30s Living-Room 4K Decentralized Streaming Spot",
    category: "Connected TV & Tech",
    format: "16:9 Landscape (TV / Living Room)",
    durationSec: 30,
    bountyUsd: 350,
    revShareBps: 750,
    brief: "Showcase instant open-storage video streaming on an HDMI TV stick with clean voiceover.",
    status: "open",
  },
];

const submissionSchema = z.object({
  rfvId: z.string().trim().min(1).max(128),
  creatorHandle: z.string().trim().min(1).max(64),
  videoUrl: z
    .string()
    .trim()
    .max(2048)
    .refine((u) => isSafePublicHttpsUrl(u), "videoUrl must be a valid public https:// URL"),
  pitchNote: z.string().trim().max(500).optional().default(""),
  payoutWallet: z.string().trim().max(64).optional().default(""),
});

function getPanoramaConfig() {
  return {
    baseUrl: getPanoramaApiBaseUrl(),
    token: getPanoramaServiceToken(),
  };
}

export async function GET(req) {
  const rl = await enforceRateLimit(req, { route: "rfv_list", limit: 60, windowMs: 60_000 });
  if (!rl.allowed) return rl.response;

  const { baseUrl, token } = getPanoramaConfig();
  if (baseUrl) {
    try {
      const res = await fetch(`${baseUrl}/v1/rfv/requests`, {
        headers: token ? { "x-panorama-service-token": token } : {},
        cache: "no-store",
        signal: AbortSignal.timeout(getPanoramaFetchTimeoutMs()),
      });
      if (res.ok) {
        const json = await res.json();
        return NextResponse.json({
          ok: true,
          requests: Array.isArray(json?.data) ? json.data : [],
          source: "panorama-market-api",
        });
      }
    } catch {
      // Fall back cleanly to preview briefs when Panorama Market API is offline
    }
  }
  return NextResponse.json({ ok: true, requests: SEEDED_RFVS, source: "preview" });
}

export async function POST(req) {
  const rl = await enforceRateLimit(req, { route: "rfv_submit", limit: 20, windowMs: 60_000 });
  if (!rl.allowed) return rl.response;

  const session = await getSession();
  if (!session?.privyUserId || !session?.channelId) {
    return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  }
  const profile = await getSessionChannel(session.privyUserId);
  if (!profile?.channel?.id) {
    return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  }
  if (profile.channel.status !== "active") {
    return NextResponse.json({ ok: false, error: "Channel is disabled" }, { status: 403 });
  }

  let body;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON payload" }, { status: 400 });
  }

  const parsed = submissionSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { ok: false, error: parsed.error.issues[0]?.message || "Invalid RFV submission payload" },
      { status: 400 },
    );
  }
  const data = parsed.data;
  if (data.payoutWallet && !isClaimableSolanaWallet(data.payoutWallet)) {
    return NextResponse.json(
      { ok: false, error: "payoutWallet must be a claimable Solana wallet address" },
      { status: 400 },
    );
  }

  const { baseUrl, token } = getPanoramaConfig();
  if (!baseUrl) {
    return NextResponse.json(
      {
        ok: true,
        submission: {
          id: `sub_preview_${Date.now()}`,
          rfvId: data.rfvId,
          creatorHandle: data.creatorHandle,
          creatorKey: profile.channel.id,
          videoUrl: data.videoUrl,
          pitchNote: data.pitchNote,
          payoutWallet: data.payoutWallet || null,
          status: "submitted",
        },
        source: "preview",
      },
      { status: 201 },
    );
  }

  try {
    const res = await fetch(
      `${baseUrl}/v1/rfv/requests/${encodeURIComponent(data.rfvId)}/submissions`,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...(token ? { "x-panorama-service-token": token } : {}),
        },
        body: JSON.stringify({
          creatorHandle: data.creatorHandle,
          videoUrl: data.videoUrl,
          pitchNote: data.pitchNote,
          payoutWallet: data.payoutWallet || undefined,
          creatorKey: profile.channel.id,
        }),
        signal: AbortSignal.timeout(getPanoramaFetchTimeoutMs()),
      },
    );
    const json = await res.json();
    if (!res.ok) {
      return NextResponse.json(
        { ok: false, error: json?.error || "Panorama RFV submission failed" },
        { status: res.status },
      );
    }
    return NextResponse.json(
      { ok: true, submission: json?.data || json, source: "panorama-market-api" },
      { status: 201 },
    );
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err?.message || "Panorama request failed" },
      { status: 502 },
    );
  }
}
