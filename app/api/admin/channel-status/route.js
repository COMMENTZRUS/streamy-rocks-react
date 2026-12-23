import { NextResponse } from "next/server";
import { z } from "zod";
import { getSession } from "../../../../lib/auth/session";
import { isStreamyAdmin } from "../../../../lib/auth/admin";
import { setChannelStatus } from "../../../../lib/db/repositories";
import { enforceRateLimit } from "../../../../lib/rateLimit";

const schema = z.object({
  channelId: z.string().trim().min(1).max(128),
  status: z.enum(["active", "disabled"]),
});

export async function POST(req) {
  const rl = await enforceRateLimit(req, { route: "admin_channel_status", limit: 30, windowMs: 60_000 });
  if (!rl.allowed) return rl.response;

  const session = await getSession();
  if (!session?.privyUserId || !isStreamyAdmin(session.privyUserId)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const ct = req.headers.get("content-type") || "";
  let raw;
  try {
    if (ct.includes("application/json")) {
      raw = await req.json();
    } else {
      const form = await req.formData();
      raw = {
        channelId: String(form.get("channelId") || ""),
        status: String(form.get("status") || ""),
      };
    }
  } catch {
    return NextResponse.json({ error: "Invalid request body" }, { status: 400 });
  }

  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || "Invalid channel status payload" },
      { status: 400 },
    );
  }

  const updated = await setChannelStatus(parsed.data.channelId, parsed.data.status);
  if (!updated) {
    return NextResponse.json({ error: "Channel not found" }, { status: 404 });
  }
  if (ct.includes("application/json")) {
    return NextResponse.json({ ok: true, channel: updated });
  }
  return NextResponse.redirect(new URL("/admin", req.url));
}
