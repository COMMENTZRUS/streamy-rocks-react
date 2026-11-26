import { NextResponse } from "next/server";
import { z } from "zod";
import { getSession } from "../../../../lib/auth/session";
import { getSessionChannel } from "../../../../lib/db/repositories";
import { DEFAULT_CHAIN_CONFIG, isValidEvmAddress } from "../../../../lib/revenue/splitter";

const localDestinations = globalThis.__streamySplitterDestinations || new Map();
globalThis.__streamySplitterDestinations = localDestinations;

const destinationSchema = z.object({
  channelId: z.string().min(1).max(128),
  destinationType: z.enum(["wallet", "splitter"]),
  address: z.string().refine(isValidEvmAddress, "Valid non-zero EVM address required"),
  chainId: z.coerce.number().int().positive().default(84532),
  tokenAddress: z
    .string()
    .optional()
    .default("")
    .refine((v) => !v || isValidEvmAddress(v), "Invalid token address"),
  collaborators: z
    .array(
      z.object({
        shareholder: z.string().refine(isValidEvmAddress, "Invalid collaborator address"),
        shares: z.coerce.number().int().nonnegative(),
      })
    )
    .max(100)
    .optional()
    .default([]),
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
          destination: json?.data || null,
          chains: DEFAULT_CHAIN_CONFIG,
          source: "streamy-payouts",
        });
      }
    } catch {
      // Fall back to local cache when payouts service is unreachable in local dev
    }
  }

  return NextResponse.json({
    ok: true,
    destination: localDestinations.get(channelId) || null,
    chains: DEFAULT_CHAIN_CONFIG,
    source: "local",
  });
}

export async function POST(req) {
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
  const chainDefaults = DEFAULT_CHAIN_CONFIG[data.chainId] || DEFAULT_CHAIN_CONFIG[84532];
  const record = {
    channelId: data.channelId,
    destinationType: data.destinationType,
    address: data.address.trim(),
    chainId: data.chainId,
    tokenAddress: data.tokenAddress || chainDefaults.usdcAddress,
    collaborators: data.collaborators,
    updatedAt: new Date().toISOString(),
  };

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
          destinationType: record.destinationType,
          address: record.address,
          chainId: record.chainId,
          tokenAddress: record.tokenAddress,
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
