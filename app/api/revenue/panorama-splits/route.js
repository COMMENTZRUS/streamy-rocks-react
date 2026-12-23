import { NextResponse } from "next/server";
import { z } from "zod";
import { getSession } from "../../../../lib/auth/session";
import { getSessionChannel } from "../../../../lib/db/repositories";
import { isClaimableSolanaWallet } from "../../../../lib/revenue/splitter";
import { getPanoramaApiBaseUrl } from "../../../../lib/config/panorama";
import { enforceRateLimit } from "../../../../lib/rateLimit";

const computeEpochSchema = z.object({
  channelId: z.string().min(1).max(128).optional(),
  poolId: z.string().max(128).optional(),
  budgetLamports: z.union([z.string(), z.number()]).transform((v) => String(v)),
  primaryCreatorWallet: z.string().min(32).max(64),
  primaryBps: z.coerce.number().int().min(0).max(10000).default(6000),
  collaborators: z
    .array(
      z.object({
        wallet: z.string().min(32).max(64),
        bps: z.coerce.number().int().min(0).max(10000),
      })
    )
    .max(100)
    .optional()
    .default([]),
  clippers: z
    .array(
      z.object({
        wallet: z.string().min(32).max(64),
        verifiedQuartileWatchUnits: z.union([z.string(), z.number()]).transform((v) => String(v)),
      })
    )
    .max(2500)
    .optional()
    .default([]),
});

function getServiceConfig() {
  return {
    payoutsUrl: String(process.env.STREAMY_PAYOUTS_API_URL || "").trim().replace(/\/+$/, ""),
    serviceKey: String(process.env.STREAMY_SERVICE_API_KEY || "").trim(),
    panoramaUrl: getPanoramaApiBaseUrl(),
    panoramaToken: String(process.env.PANORAMA_SERVICE_TOKEN || "").trim(),
  };
}

export async function GET(req) {
  const { searchParams } = new URL(req.url);
  const poolId = String(searchParams.get("poolId") || "").trim();
  const epochIndex = Number(searchParams.get("epochIndex") || 1);
  const wallet = String(searchParams.get("wallet") || "").trim();

  if (!poolId || !isClaimableSolanaWallet(wallet) || !Number.isInteger(epochIndex) || epochIndex < 1) {
    return NextResponse.json(
      { ok: false, error: "Valid poolId, epochIndex (>=1), and claimable Solana wallet required" },
      { status: 400 }
    );
  }

  const { panoramaUrl, panoramaToken } = getServiceConfig();
  if (!panoramaUrl) {
    return NextResponse.json(
      { ok: false, error: "PANORAMA_API_BASE_URL is not configured on this server" },
      { status: 503 }
    );
  }

  try {
    const res = await fetch(
      `${panoramaUrl}/v1/splits/${encodeURIComponent(poolId)}/epochs/${epochIndex}/proof/${encodeURIComponent(wallet)}`,
      {
        headers: panoramaToken ? { "x-panorama-service-token": panoramaToken } : {},
        cache: "no-store",
      }
    );
    const json = await res.json();
    if (!res.ok) {
      return NextResponse.json({ ok: false, error: json?.error || "Proof lookup failed" }, { status: res.status });
    }
    return NextResponse.json({ ok: true, proof: json?.data || json });
  } catch (err) {
    return NextResponse.json({ ok: false, error: err?.message || "Panorama request failed" }, { status: 502 });
  }
}

export async function POST(req) {
  const rl = await enforceRateLimit(req, { route: "panorama_splits", limit: 30, windowMs: 60_000 });
  if (!rl.allowed) return rl.response;

  const session = await getSession();
  const profile = await getSessionChannel(session?.privyUserId);
  const body = await req.json();
  const parsed = computeEpochSchema.safeParse({
    ...body,
    channelId: body?.channelId || profile.channel.id,
  });

  if (!parsed.success) {
    return NextResponse.json(
      { ok: false, error: parsed.error.issues[0]?.message || "Invalid streamy_video split payload" },
      { status: 400 }
    );
  }
  if (!isClaimableSolanaWallet(parsed.data.primaryCreatorWallet)) {
    return NextResponse.json(
      { ok: false, error: "primaryCreatorWallet must be a claimable Solana wallet (not an executable program ID)" },
      { status: 400 }
    );
  }

  const { payoutsUrl, serviceKey } = getServiceConfig();
  if (!payoutsUrl) {
    return NextResponse.json(
      { ok: false, error: "STREAMY_PAYOUTS_API_URL is not configured on this server" },
      { status: 503 }
    );
  }

  try {
    const res = await fetch(
      `${payoutsUrl}/channels/${encodeURIComponent(parsed.data.channelId)}/panorama-split-epoch`,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...(serviceKey ? { "x-streamy-key": serviceKey } : {}),
        },
        body: JSON.stringify(parsed.data),
      }
    );
    const json = await res.json();
    if (!res.ok) {
      return NextResponse.json({ ok: false, error: json?.error || "Split epoch failed" }, { status: res.status });
    }
    return NextResponse.json({ ok: true, ...(json?.data || json) }, { status: 201 });
  } catch (err) {
    return NextResponse.json({ ok: false, error: err?.message || "Payouts service failed" }, { status: 502 });
  }
}
