import { NextResponse } from "next/server";
import { z } from "zod";
import { createPayoutRequest, listPayouts, updatePayoutStatus } from "../../../lib/db/repositories";
import { enforceRateLimit } from "../../../lib/rateLimit";

const schema = z.object({
  action: z.enum(["create", "execute", "mark_failed"]).optional().default("create"),
  channelId: z.string().min(1),
  payoutId: z.string().optional().default(""),
  amountMicros: z.coerce.number().int().nonnegative().optional().default(0),
  destination: z.string().optional().default(""),
  externalRef: z.string().optional().default(""),
});

export async function POST(req) {
  const rl = await enforceRateLimit(req, { route: "payouts", limit: 30, windowMs: 60_000 });
  if (!rl.allowed) return rl.response;

  const contentType = req.headers.get("content-type") || "";
  let payload;
  if (contentType.includes("application/json")) {
    payload = schema.parse(await req.json());
  } else {
    const form = await req.formData();
    payload = schema.parse({
      action: String(form.get("action") || "create"),
      channelId: String(form.get("channelId") || ""),
      payoutId: String(form.get("payoutId") || ""),
      amountMicros: String(form.get("amountMicros") || "0"),
      destination: String(form.get("destination") || ""),
      externalRef: String(form.get("externalRef") || ""),
    });
  }
  let payout;
  if (payload.action === "create") {
    payout = await createPayoutRequest(payload);
  } else if (payload.action === "execute") {
    payout = await updatePayoutStatus({
      payoutId: payload.payoutId,
      status: "paid",
      externalRef: payload.externalRef || `panorama_payout_${Date.now()}`,
    });
  } else {
    payout = await updatePayoutStatus({
      payoutId: payload.payoutId,
      status: "failed",
      externalRef: payload.externalRef || "",
    });
  }
  if (!contentType.includes("application/json")) {
    return NextResponse.redirect(new URL("/dashboard/revenue", req.url));
  }
  return NextResponse.json({ ok: true, payout });
}

export async function GET(req) {
  const { searchParams } = new URL(req.url);
  const channelId = searchParams.get("channelId");
  if (!channelId) return NextResponse.json({ error: "channelId required" }, { status: 400 });
  const payouts = await listPayouts(channelId);
  return NextResponse.json({ ok: true, payouts });
}
