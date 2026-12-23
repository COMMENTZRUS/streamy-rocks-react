import { NextResponse } from "next/server";
import { z } from "zod";
import { getSession } from "../../../lib/auth/session";
import { isStreamyAdmin } from "../../../lib/auth/admin";
import {
  createPayoutRequest,
  getChannelAvailableBalanceMicros,
  listPayouts,
  updatePayoutStatus,
} from "../../../lib/db/repositories";
import { enforceRateLimit } from "../../../lib/rateLimit";

const schema = z.object({
  action: z.enum(["create", "execute", "mark_failed"]).optional().default("create"),
  channelId: z.string().trim().max(128).optional().default(""),
  payoutId: z.string().trim().max(128).optional().default(""),
  amountMicros: z.coerce.number().int().nonnegative().optional().default(0),
  destination: z.string().trim().max(256).optional().default(""),
  externalRef: z.string().trim().max(256).optional().default(""),
});

export async function POST(req) {
  const rl = await enforceRateLimit(req, { route: "payouts", limit: 30, windowMs: 60_000 });
  if (!rl.allowed) return rl.response;

  const session = await getSession();
  if (!session?.channelId || !session?.privyUserId) {
    return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  }

  const isAdmin = isStreamyAdmin(session.privyUserId);
  const contentType = req.headers.get("content-type") || "";
  const wantsJson =
    contentType.includes("application/json") ||
    (req.headers.get("accept") || "").includes("application/json");

  let rawInput;
  try {
    if (contentType.includes("application/json")) {
      rawInput = await req.json();
    } else {
      const form = await req.formData();
      rawInput = {
        action: String(form.get("action") || "create"),
        channelId: String(form.get("channelId") || ""),
        payoutId: String(form.get("payoutId") || ""),
        amountMicros: String(form.get("amountMicros") || "0"),
        destination: String(form.get("destination") || ""),
        externalRef: String(form.get("externalRef") || ""),
      };
    }
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid request body" }, { status: 400 });
  }

  const parsed = schema.safeParse(rawInput);
  if (!parsed.success) {
    return NextResponse.json(
      { ok: false, error: parsed.error.issues[0]?.message || "Invalid payout payload" },
      { status: 400 },
    );
  }
  const payload = parsed.data;

  let payout;
  if (payload.action === "create") {
    const requestedChannelId = payload.channelId || session.channelId;
    if (requestedChannelId !== session.channelId && !isAdmin) {
      return NextResponse.json({ ok: false, error: "Forbidden" }, { status: 403 });
    }
    if (payload.amountMicros <= 0) {
      return NextResponse.json(
        { ok: false, error: "amountMicros must be greater than 0" },
        { status: 400 },
      );
    }
    try {
      payout = await createPayoutRequest({
        channelId: requestedChannelId,
        amountMicros: payload.amountMicros,
        destination: payload.destination,
      });
    } catch (err) {
      if (err?.code === "INSUFFICIENT_BALANCE") {
        return NextResponse.json(
          {
            ok: false,
            error: err.message,
            availableMicros: err.availableMicros ?? 0,
          },
          { status: 400 },
        );
      }
      if (err?.code === "INVALID_AMOUNT") {
        return NextResponse.json({ ok: false, error: err.message }, { status: 400 });
      }
      throw err;
    }
  } else {
    // execute / mark_failed are strictly admin-only operations
    if (!isAdmin) {
      return NextResponse.json(
        { ok: false, error: "Forbidden: admin authorization required" },
        { status: 403 },
      );
    }
    if (!payload.payoutId) {
      return NextResponse.json({ ok: false, error: "payoutId required" }, { status: 400 });
    }
    const targetStatus = payload.action === "execute" ? "paid" : "failed";
    try {
      payout = await updatePayoutStatus({
        payoutId: payload.payoutId,
        status: targetStatus,
        externalRef:
          payload.action === "execute"
            ? payload.externalRef || `panorama_payout_${Date.now()}`
            : payload.externalRef || "",
      });
    } catch (err) {
      if (err?.code === "INVALID_STATE_TRANSITION") {
        return NextResponse.json({ ok: false, error: err.message }, { status: 409 });
      }
      throw err;
    }
    if (!payout) {
      return NextResponse.json({ ok: false, error: "Payout not found" }, { status: 404 });
    }
  }

  if (!wantsJson) {
    return NextResponse.redirect(new URL("/dashboard/revenue", req.url));
  }
  return NextResponse.json({ ok: true, payout });
}

export async function GET(req) {
  const rl = await enforceRateLimit(req, { route: "payouts_get", limit: 60, windowMs: 60_000 });
  if (!rl.allowed) return rl.response;

  const session = await getSession();
  if (!session?.channelId || !session?.privyUserId) {
    return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  }

  const { searchParams } = new URL(req.url);
  const requestedChannelId = String(searchParams.get("channelId") || "").trim();
  const isAdmin = isStreamyAdmin(session.privyUserId);
  if (requestedChannelId && requestedChannelId !== session.channelId && !isAdmin) {
    return NextResponse.json({ ok: false, error: "Forbidden" }, { status: 403 });
  }
  const channelId = requestedChannelId && isAdmin ? requestedChannelId : session.channelId;

  const [payouts, availableMicros] = await Promise.all([
    listPayouts(channelId),
    getChannelAvailableBalanceMicros(channelId),
  ]);
  return NextResponse.json({ ok: true, channelId, availableMicros, payouts });
}
