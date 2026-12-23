import { NextResponse } from "next/server";
import { z } from "zod";
import { getSession } from "../../../../lib/auth/session";
import { isStreamyAdmin } from "../../../../lib/auth/admin";
import { buildServiceAuthHeaders } from "../../../../lib/auth/serviceJwt";
import { isClaimableSolanaWallet } from "../../../../lib/revenue/splitter";
import { getPanoramaApiBaseUrl, getPanoramaServiceToken } from "../../../../lib/config/panorama";
import { enforceRateLimit } from "../../../../lib/rateLimit";

const UNSIGNED_INT_STRING_RE = /^\d+$/;

const unsignedIntString = (fieldName) =>
  z
    .union([z.string(), z.number()])
    .transform((v) => String(v).trim())
    .refine(
      (s) => UNSIGNED_INT_STRING_RE.test(s),
      `${fieldName} must be a non-negative integer string`,
    );

const computeEpochSchema = z
  .object({
    channelId: z.string().trim().min(1).max(128).optional(),
    poolId: z.string().trim().max(128).optional(),
    budgetLamports: unsignedIntString("budgetLamports").refine(
      (s) => BigInt(s) > 0n,
      "budgetLamports must be greater than 0",
    ),
    primaryCreatorWallet: z.string().trim().min(32).max(64),
    primaryBps: z.coerce.number().int().min(0).max(10000).default(6000),
    collaborators: z
      .array(
        z.object({
          wallet: z.string().trim().min(32).max(64),
          bps: z.coerce.number().int().min(0).max(10000),
        }),
      )
      .max(100)
      .optional()
      .default([]),
    clippers: z
      .array(
        z.object({
          wallet: z.string().trim().min(32).max(64),
          verifiedQuartileWatchUnits: unsignedIntString("verifiedQuartileWatchUnits"),
        }),
      )
      .max(2500)
      .optional()
      .default([]),
  })
  .superRefine((val, ctx) => {
    if (!isClaimableSolanaWallet(val.primaryCreatorWallet)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "primaryCreatorWallet must be a claimable Solana wallet (not an executable program ID)",
      });
    }
    let totalBps = Number(val.primaryBps);
    for (const collaborator of val.collaborators) {
      if (!isClaimableSolanaWallet(collaborator.wallet)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Invalid collaborator Solana wallet: ${collaborator.wallet}`,
        });
      }
      totalBps += Number(collaborator.bps);
    }
    if (totalBps > 10000) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `Total basis points (${totalBps}) exceeds maximum 10000`,
      });
    }
    for (const clipper of val.clippers) {
      if (!isClaimableSolanaWallet(clipper.wallet)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Invalid clipper Solana wallet: ${clipper.wallet}`,
        });
      }
    }
  });

function getServiceConfig() {
  return {
    payoutsUrl: String(process.env.STREAMY_PAYOUTS_API_URL || "").trim().replace(/\/+$/, ""),
    panoramaUrl: getPanoramaApiBaseUrl(),
    panoramaToken: getPanoramaServiceToken(),
  };
}

export async function GET(req) {
  const rl = await enforceRateLimit(req, { route: "panorama_splits_get", limit: 60, windowMs: 60_000 });
  if (!rl.allowed) return rl.response;

  const session = await getSession();
  if (!session?.channelId || !session?.privyUserId) {
    return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  }

  const { searchParams } = new URL(req.url);
  const poolId = String(searchParams.get("poolId") || "").trim();
  const epochIndex = Number(searchParams.get("epochIndex") || 1);
  const wallet = String(searchParams.get("wallet") || "").trim();

  if (!poolId || !isClaimableSolanaWallet(wallet) || !Number.isInteger(epochIndex) || epochIndex < 1) {
    return NextResponse.json(
      { ok: false, error: "Valid poolId, epochIndex (>=1), and claimable Solana wallet required" },
      { status: 400 },
    );
  }

  const { panoramaUrl, panoramaToken } = getServiceConfig();
  if (!panoramaUrl) {
    return NextResponse.json(
      { ok: false, error: "PANORAMA_API_BASE_URL is not configured on this server" },
      { status: 503 },
    );
  }

  try {
    const res = await fetch(
      `${panoramaUrl}/v1/splits/${encodeURIComponent(poolId)}/epochs/${epochIndex}/proof/${encodeURIComponent(wallet)}`,
      {
        headers: panoramaToken ? { "x-panorama-service-token": panoramaToken } : {},
        cache: "no-store",
      },
    );
    const json = await res.json();
    if (!res.ok) {
      return NextResponse.json(
        { ok: false, error: json?.error || "Proof lookup failed" },
        { status: res.status },
      );
    }
    return NextResponse.json({ ok: true, proof: json?.data || json });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err?.message || "Panorama request failed" },
      { status: 502 },
    );
  }
}

export async function POST(req) {
  const rl = await enforceRateLimit(req, { route: "panorama_splits", limit: 30, windowMs: 60_000 });
  if (!rl.allowed) return rl.response;

  const session = await getSession();
  if (!session?.channelId || !session?.privyUserId) {
    return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  }

  let body;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON payload" }, { status: 400 });
  }

  const requestedChannelId = String(body?.channelId || "").trim();
  const isAdmin = isStreamyAdmin(session.privyUserId);
  if (requestedChannelId && requestedChannelId !== session.channelId && !isAdmin) {
    return NextResponse.json({ ok: false, error: "Forbidden" }, { status: 403 });
  }
  const channelId = requestedChannelId && isAdmin ? requestedChannelId : session.channelId;

  const parsed = computeEpochSchema.safeParse({
    ...body,
    channelId,
  });

  if (!parsed.success) {
    return NextResponse.json(
      { ok: false, error: parsed.error.issues[0]?.message || "Invalid streamy_video split payload" },
      { status: 400 },
    );
  }

  const { payoutsUrl } = getServiceConfig();
  if (!payoutsUrl) {
    return NextResponse.json(
      { ok: false, error: "STREAMY_PAYOUTS_API_URL is not configured on this server" },
      { status: 503 },
    );
  }

  try {
    const res = await fetch(
      `${payoutsUrl}/channels/${encodeURIComponent(channelId)}/panorama-split-epoch`,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...buildServiceAuthHeaders({ scope: ["internal:write", "internal:read"] }),
        },
        body: JSON.stringify(parsed.data),
      },
    );
    const json = await res.json();
    if (!res.ok) {
      return NextResponse.json(
        { ok: false, error: json?.error || "Split epoch failed" },
        { status: res.status },
      );
    }
    return NextResponse.json({ ok: true, ...(json?.data || json) }, { status: 201 });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err?.message || "Payouts service failed" },
      { status: 502 },
    );
  }
}
