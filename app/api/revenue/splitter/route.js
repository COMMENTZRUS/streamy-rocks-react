import { NextResponse } from "next/server";
import { z } from "zod";
import { getSession } from "../../../../lib/auth/session";
import { isStreamyAdmin } from "../../../../lib/auth/admin";
import { buildServiceAuthHeaders } from "../../../../lib/auth/serviceJwt";
import { hasDatabase } from "../../../../lib/db/client";
import {
  getSplitterDestination,
  upsertSplitterDestination,
} from "../../../../lib/db/repositories";
import {
  EVM_CHAIN_CONFIG,
  SOLANA_NETWORK_CONFIG,
  getEvmChainConfig,
  isValidAddressForFamily,
} from "../../../../lib/revenue/splitter";
import { enforceRateLimit } from "../../../../lib/rateLimit";

const ALLOWED_EVM_CHAIN_IDS = new Set(Object.keys(EVM_CHAIN_CONFIG).map(Number));
const ALLOWED_SOLANA_NETWORKS = new Set(Object.keys(SOLANA_NETWORK_CONFIG));

function getDefaultSolanaNetwork() {
  return process.env.NODE_ENV === "production" ? "mainnet-beta" : "devnet";
}

function getDefaultEvmChainId() {
  return process.env.NODE_ENV === "production" ? 8453 : 84532;
}

const destinationSchema = z
  .object({
    channelId: z.string().trim().min(1).max(128).optional(),
    chainFamily: z.enum(["solana", "evm"]).default("solana"),
    network: z.string().trim().max(32).optional().default(""),
    destinationType: z.enum(["wallet", "splitter"]),
    address: z.string().trim().min(32).max(64),
    chainId: z.coerce.number().int().positive().nullable().optional().default(null),
    tokenAddress: z.string().trim().max(64).optional().default(""),
    panoramaSplitPoolId: z.string().trim().max(128).optional().default(""),
    collaborators: z
      .array(
        z.object({
          shareholder: z.string().trim().min(32).max(64),
          shares: z.coerce.number().int().nonnegative(),
        }),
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
            ? "Valid claimable Solana Base58 address required"
            : "Valid non-zero EVM 0x address required",
      });
    }
    if (val.tokenAddress && !isValidAddressForFamily(val.chainFamily, val.tokenAddress)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Invalid USDC mint / token address for selected chain",
      });
    }
    if (val.chainFamily === "solana" && val.network && !ALLOWED_SOLANA_NETWORKS.has(val.network)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Unsupported Solana network; expected 'mainnet-beta' or 'devnet'",
      });
    }
    if (val.chainFamily === "evm" && val.chainId !== null && !ALLOWED_EVM_CHAIN_IDS.has(Number(val.chainId))) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `Unsupported EVM chainId; allowed: ${[...ALLOWED_EVM_CHAIN_IDS].join(", ")}`,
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

function getPayoutsBaseUrl() {
  return String(process.env.STREAMY_PAYOUTS_API_URL || "").trim().replace(/\/+$/, "");
}

function resolveAuthorizedChannelId(session, requestedChannelId) {
  const requested = String(requestedChannelId || "").trim();
  if (!requested || requested === session.channelId) {
    return { allowed: true, channelId: session.channelId };
  }
  if (isStreamyAdmin(session.privyUserId)) {
    return { allowed: true, channelId: requested };
  }
  return { allowed: false, channelId: null };
}

export async function GET(req) {
  const rl = await enforceRateLimit(req, { route: "revenue_splitter_get", limit: 60, windowMs: 60_000 });
  if (!rl.allowed) return rl.response;

  const session = await getSession();
  if (!session?.channelId || !session?.privyUserId) {
    return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  }

  const { searchParams } = new URL(req.url);
  const access = resolveAuthorizedChannelId(session, searchParams.get("channelId"));
  if (!access.allowed) {
    return NextResponse.json({ ok: false, error: "Forbidden" }, { status: 403 });
  }
  const channelId = access.channelId;
  const evmChains = getEvmChainConfig();

  const baseUrl = getPayoutsBaseUrl();
  if (baseUrl) {
    try {
      const res = await fetch(
        `${baseUrl}/channels/${encodeURIComponent(channelId)}/payout-destination`,
        {
          headers: buildServiceAuthHeaders({ scope: ["internal:read"] }),
          cache: "no-store",
          signal: AbortSignal.timeout(5000),
        },
      );
      if (res.ok) {
        const json = await res.json();
        return NextResponse.json({
          ok: true,
          asset: "USDC",
          destination: json?.data || null,
          evmChains,
          solanaNetworks: SOLANA_NETWORK_CONFIG,
          defaults: {
            solanaNetwork: getDefaultSolanaNetwork(),
            evmChainId: getDefaultEvmChainId(),
          },
          source: "streamy-payouts",
        });
      }
    } catch {
      // Fall back to persistent DB (or local memory when DATABASE_URL is unset)
    }
  }

  const destination = await getSplitterDestination(channelId);
  return NextResponse.json({
    ok: true,
    asset: "USDC",
    destination,
    evmChains,
    solanaNetworks: SOLANA_NETWORK_CONFIG,
    defaults: {
      solanaNetwork: getDefaultSolanaNetwork(),
      evmChainId: getDefaultEvmChainId(),
    },
    source: hasDatabase() ? "postgres" : "local",
  });
}

export async function POST(req) {
  const rl = await enforceRateLimit(req, { route: "revenue_splitter", limit: 30, windowMs: 60_000 });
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

  const access = resolveAuthorizedChannelId(session, body?.channelId);
  if (!access.allowed) {
    return NextResponse.json({ ok: false, error: "Forbidden" }, { status: 403 });
  }

  const parsed = destinationSchema.safeParse({
    ...body,
    channelId: access.channelId,
  });

  if (!parsed.success) {
    return NextResponse.json(
      { ok: false, error: parsed.error.issues[0]?.message || "Invalid payload" },
      { status: 400 },
    );
  }

  const data = parsed.data;
  const channelId = access.channelId;
  const evmChains = getEvmChainConfig();
  let record;

  if (data.chainFamily === "solana") {
    const net = data.network || getDefaultSolanaNetwork();
    const solCfg = SOLANA_NETWORK_CONFIG[net];
    record = {
      channelId,
      chainFamily: "solana",
      network: net,
      asset: "USDC",
      destinationType: data.destinationType,
      address: data.address,
      chainId: null,
      tokenAddress: data.tokenAddress || solCfg.usdcMint,
      panoramaSplitPoolId: data.panoramaSplitPoolId || null,
      // Always derive audited splitterProgramId server-side from canonical network config.
      splitterProgramId: solCfg.panoramaSplitterProgramId,
      collaborators: data.collaborators,
      updatedAt: new Date().toISOString(),
    };
  } else {
    const evmChainId = data.chainId !== null ? Number(data.chainId) : getDefaultEvmChainId();
    const evmCfg = evmChains[evmChainId];
    if (!evmCfg) {
      return NextResponse.json(
        { ok: false, error: `Unsupported EVM chainId: ${evmChainId}` },
        { status: 400 },
      );
    }
    record = {
      channelId,
      chainFamily: "evm",
      network: evmCfg.network,
      asset: "USDC",
      destinationType: data.destinationType,
      address: data.address,
      chainId: evmChainId,
      tokenAddress: data.tokenAddress || evmCfg.usdcAddress,
      panoramaSplitPoolId: null,
      splitterProgramId: null,
      collaborators: data.collaborators,
      updatedAt: new Date().toISOString(),
    };
  }

  const persisted = await upsertSplitterDestination(record);

  const baseUrl = getPayoutsBaseUrl();
  let syncedToPayouts = false;
  if (baseUrl) {
    try {
      const res = await fetch(
        `${baseUrl}/channels/${encodeURIComponent(channelId)}/payout-destination`,
        {
          method: "PUT",
          headers: {
            "content-type": "application/json",
            ...buildServiceAuthHeaders({ scope: ["internal:write", "internal:read"] }),
          },
          body: JSON.stringify({
            chainFamily: persisted.chainFamily,
            network: persisted.network,
            destinationType: persisted.destinationType,
            address: persisted.address,
            chainId: persisted.chainId,
            tokenAddress: persisted.tokenAddress,
            panoramaSplitPoolId: persisted.panoramaSplitPoolId,
            splitterProgramId: persisted.splitterProgramId,
            collaborators: persisted.collaborators,
          }),
          signal: AbortSignal.timeout(5000),
        },
      );
      syncedToPayouts = res.ok;
    } catch {
      syncedToPayouts = false;
    }
  }

  return NextResponse.json({
    ok: true,
    destination: persisted,
    syncedToPayouts,
    source: hasDatabase() ? "postgres" : "local",
  });
}
