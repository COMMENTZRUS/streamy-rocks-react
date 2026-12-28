import { NextResponse } from "next/server";
import { getSession } from "../../../../lib/auth/session";
import { isStreamyAdmin } from "../../../../lib/auth/admin";
import { settleChannelRevenue } from "../../../../lib/db/repositories";
import { calculateSplit } from "../../../../lib/revenue/settlement";
import { enforceRateLimit } from "../../../../lib/rateLimit";

export async function POST(req) {
  const rl = await enforceRateLimit(req, { route: "revenue_settle", limit: 20, windowMs: 60_000 });
  if (!rl.allowed) return rl.response;

  const session = await getSession();
  if (!session?.channelId || !session?.privyUserId) {
    return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  }

  const contentType = req.headers.get("content-type") || "";
  let requestedChannelId = "";
  try {
    if (contentType.includes("application/json")) {
      const body = await req.json();
      requestedChannelId = String(body?.channelId || "").trim();
    } else {
      const form = await req.formData();
      requestedChannelId = String(form.get("channelId") || "").trim();
    }
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid request body" }, { status: 400 });
  }

  const isAdmin = isStreamyAdmin(session.privyUserId);
  if (requestedChannelId && requestedChannelId !== session.channelId && !isAdmin) {
    return NextResponse.json({ ok: false, error: "Forbidden" }, { status: 403 });
  }
  const channelId = requestedChannelId && isAdmin ? requestedChannelId : session.channelId;

  const row = await settleChannelRevenue(channelId);
  const grossMicros = Number(row?.grossMicros ?? row?.gross_micros ?? 0);
  const check = calculateSplit(grossMicros);
  return NextResponse.json({
    ok: true,
    row,
    check,
    batchSize: Number(row?.batchSize ?? 0),
    hasMore: Boolean(row?.hasMore),
  });
}
