import { NextResponse } from "next/server";
import { settleChannelRevenue } from "../../../../lib/db/repositories";
import { calculateSplit } from "../../../../lib/revenue/settlement";

export async function POST(req) {
  const form = await req.formData();
  const channelId = String(form.get("channelId") || "");
  if (!channelId) {
    return NextResponse.json({ error: "channelId required" }, { status: 400 });
  }
  const row = await settleChannelRevenue(channelId);
  const check = calculateSplit(row.grossMicros);
  return NextResponse.json({ ok: true, row, check });
}
