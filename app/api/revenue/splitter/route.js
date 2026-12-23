import { NextResponse } from "next/server";
import { z } from "zod";
import { getSession } from "../../../../lib/auth/session";
import { getSessionChannel } from "../../../../lib/db/repositories";
import {
  EVM_CHAIN_CONFIG,
  SOLANA_NETWORK_CONFIG,
  isValidAddressForFamily,
} from "../../../../lib/revenue/splitter";
import { enforceRateLimit } from "../../../../lib/rateLimit";

const localDestinations = globalThis.__streamySplitterDestinations || new Map();
globalThis.__streamySplitterDestinations = localDestinations;

const destinationSchema = z
  .object({
    channelId: z.string().min(1).max(128),
    chainFamily: z.enum(["solana", "evm"]).default("solana"),
    network: z.string().max(32).optional().default(""),
    destinationType: z.enum(["wallet", "splitter"]),
    address: z.string().min(32).max(64),
    chainId: z.coerce.number().int().positive().nullable().optional().default(null),
    tokenAddress: z.string().max(64).optional().default(""),
    panoramaSplitPoolId: z.string().max(128).optional().default(""),
    splitterProgramId: z.string().max(64).optional().default(""),
    collaborators: z
      .array(
        z.object({
          shareholder: z.string().min(32).max(64),
          shares: z.coerce.number().int().nonnegative(),
        })
      )
      .max(100)
      .optional()
      .default([]),
  })
  .superRefine((val, ctx) => {
    if (!isValidAddressForFamily(val.chainFamily, val.address)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message:
          val.chainFamily === "solana"
            ? "Valid Solana Base58 address required"
            : "Valid non-zero EVM 0x address required",
      });
    }
    if (val.tokenAddress && !isValidAddressForFamily(val.chainFamily, val.tokenAddress)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Invalid USDC mint / token address for selected chain",
      });
    }
    for (const c of val.collaborators) {
      if (!isValidAddressForFamily(val.chainFamily, c.shareholder)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Invalid collaborator address: ${c.shareholder}`,
        });
      }
    }
  });

function getPayoutsServiceConfig() {
  return {
    baseUrl: String(process.env.STREAMY_PAYOUTS_API_URL || "").trim().replace(/\/+$/, ""),
    apiKey: String(process.env.STREAMY_SERVICE_API_KEY || "").trim(),
  };
}

export async function GET(req) {
  const session = await getSession();
  const profile = await getSessionChannel(session?.privyUserId);
  const { searchParams } = new URL(req.url);
  const channelId = searchParams.get("channelId") || profile.channel.id;

  const { baseUrl, apiKey } = getPayoutsServiceConfig();
  if (baseUrl) {
    try {
      const res = await fetch(`${baseUrl}/channels/${encodeURIComponent(channelId)}/payout-destination`, {
        headers: apiKey ? { "x-streamy-key": apiKey } : {},
        cache: "no-store",
      });
      if (res.ok) {
        const json = await res.json();
        return NextResponse.json({
          ok: true,
          asset: "USDC",
          destination: json?.data || null,
          evmChains: EVM_CHAIN_CONFIG,
          solanaNetworks: SOLANA_NETWORK_CONFIG,
          source: "streamy-payouts",
        });
      }
    } catch {
      // Fall back to local cache when payouts service is unreachable in local dev
    }
  }

  return NextResponse.json({
    ok: true,
    asset: "USDC",
    destination: localDestinations.get(channelId) || null,
    evmChains: EVM_CHAIN_CONFIG,
    solanaNetworks: SOLANA_NETWORK_CONFIG,
    source: "local",
  });
}

export async function POST(req) {
  const rl = await enforceRateLimit(req, { route: "revenue_splitter", limit: 30, windowMs: 60_000 });
  if (!rl.allowed) return rl.response;

  const session = await getSession();
  const profile = await getSessionChannel(session?.privyUserId);
  const body = await req.json();
  const parsed = destinationSchema.safeParse({
    ...body,
    channelId: body?.channelId || profile.channel.id,
  });

  if (!parsed.success) {
    return NextResponse.json(
      { ok: false, error: parsed.error.issues[0]?.message || "Invalid payload" },
      { status: 400 }
    );
  }

  const data = parsed.data;
  let record;

  if (data.chainFamily === "solana") {
    const net = data.network === "mainnet-beta" ? "mainnet-beta" : "devnet";
    const solCfg = SOLANA_NETWORK_CONFIG[net];
    record = {
      channelId: data.channelId,
      chainFamily: "solana",
      network: net,
      asset: "USDC",
      destinationType: data.destinationType,
      address: data.address.trim(),
      chainId: null,
      tokenAddress: data.tokenAddress || solCfg.usdcMint,
      panoramaSplitPoolId: data.panoramaSplitPoolId ? data.panoramaSplitPoolId.trim() : null,
      splitterProgramId: data.splitterProgramId ? data.splitterProgramId.trim() : solCfg.panoramaSplitterProgramId,
      collaborators: data.collaborators,
      updatedAt: new Date().toISOString(),
    };
  } else {
    const evmChainId = Number(data.chainId || 84532);
    const evmCfg = EVM_CHAIN_CONFIG[evmChainId] || EVM_CHAIN_CONFIG[84532];
    record = {
      channelId: data.channelId,
      chainFamily: "evm",
      network: evmCfg.network,
      asset: "USDC",
      destinationType: data.destinationType,
      address: data.address.trim(),
      chainId: evmChainId,
      tokenAddress: data.tokenAddress || evmCfg.usdcAddress,
      panoramaSplitPoolId: null,
      splitterProgramId: null,
      collaborators: data.collaborators,
      updatedAt: new Date().toISOString(),
    };
  }

  localDestinations.set(data.channelId, record);

  const { baseUrl, apiKey } = getPayoutsServiceConfig();
  let syncedToPayouts = false;
  if (baseUrl) {
    try {
      const res = await fetch(`${baseUrl}/channels/${encodeURIComponent(data.channelId)}/payout-destination`, {
        method: "PUT",
        headers: {
          "content-type": "application/json",
          ...(apiKey ? { "x-streamy-key": apiKey } : {}),
        },
        body: JSON.stringify({
          chainFamily: record.chainFamily,
          network: record.network,
          destinationType: record.destinationType,
          address: record.address,
          chainId: record.chainId,
          tokenAddress: record.tokenAddress,
          panoramaSplitPoolId: record.panoramaSplitPoolId,
          splitterProgramId: record.splitterProgramId,
          collaborators: record.collaborators,
        }),
      });
      syncedToPayouts = res.ok;
    } catch {
      syncedToPayouts = false;
    }
  }

  return NextResponse.json({ ok: true, destination: record, syncedToPayouts });
}
