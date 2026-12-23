import { NextResponse } from "next/server";
import { settleChannelRevenue } from "../../../../lib/db/repositories";
import { calculateSplit } from "../../../../lib/revenue/settlement";
import { enforceRateLimit } from "../../../../lib/rateLimit";

export async function POST(req) {
  const rl = await enforceRateLimit(req, { route: "revenue_settle", limit: 20, windowMs: 60_000 });
  if (!rl.allowed) return rl.response;

  const form = await req.formData();
  const channelId = String(form.get("channelId") || "");
  if (!channelId) {
    return NextResponse.json({ error: "channelId required" }, { status: 400 });
  }
  const row = await settleChannelRevenue(channelId);
  const check = calculateSplit(row.grossMicros);
  return NextResponse.json({ ok: true, row, check });
}
