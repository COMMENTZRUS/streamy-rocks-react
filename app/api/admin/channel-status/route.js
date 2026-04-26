import { NextResponse } from "next/server";
import { getSession } from "../../../../lib/auth/session";
import { isStreamyAdmin } from "../../../../lib/auth/admin";
import { setChannelStatus } from "../../../../lib/db/repositories";

export async function POST(req) {
  const session = await getSession();
  if (!session?.privyUserId || !isStreamyAdmin(session.privyUserId)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const form = await req.formData();
  const channelId = String(form.get("channelId") || "");
  const status = String(form.get("status") || "active");
  await setChannelStatus(channelId, status);
  return NextResponse.redirect(new URL("/admin", req.url));
}
