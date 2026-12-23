import { NextResponse } from "next/server";
import { getSession } from "../../../../lib/auth/session";
import { isStreamyAdmin } from "../../../../lib/auth/admin";
import { PanoramaAdProvider } from "../../../../lib/ads/panorama";
import { settleChannelRevenue } from "../../../../lib/db/repositories";
import { enforceRateLimit } from "../../../../lib/rateLimit";

export async function POST(req) {
  const rl = await enforceRateLimit(req, { route: "revenue_reconcile", limit: 20, windowMs: 60_000 });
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

  const provider = new PanoramaAdProvider();
  const now = new Date();
  const sevenDaysAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
  const providerBatch = await provider.fetchRevenueBatch({
    from: sevenDaysAgo.toISOString(),
    to: now.toISOString(),
    channelId,
  });
  const providerGross = providerBatch.rows
    .filter((row) => row.channelId === channelId)
    .reduce((sum, row) => sum + Number(row.revenueMicros || 0), 0);
  const settlement = await settleChannelRevenue(channelId, {
    source: "panorama-batch",
    overrideGrossMicros: providerGross,
  });
  const mismatchWarning = providerBatch.source === "live" && providerGross === 0;
  if (!contentType.includes("application/json")) {
    return NextResponse.redirect(new URL("/dashboard/revenue", req.url));
  }
  return NextResponse.json({
    ok: true,
    providerBatch,
    settlement,
    providerGrossMicros: providerGross,
    mismatchWarning,
  });
}
