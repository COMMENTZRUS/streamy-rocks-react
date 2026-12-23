import { NextResponse } from "next/server";
import { z } from "zod";
import { createSession } from "../../../../lib/auth/session";
import { ensureUserAndChannel } from "../../../../lib/db/repositories";
import { verifyPrivyAccessToken } from "../../../../lib/auth/privy";
import { enforceRateLimit } from "../../../../lib/rateLimit";

const schema = z.object({
  privyUserId: z.string().min(3),
  email: z.string().optional().default(""),
  wallet: z.string().optional().default(""),
  accessToken: z.string().optional(),
});

export async function POST(req) {
  const rl = await enforceRateLimit(req, { route: "auth_session", limit: 30, windowMs: 60_000 });
  if (!rl.allowed) return rl.response;

  const payload = schema.parse(await req.json());
  const strict = process.env.REQUIRE_PRIVY_SERVER_VERIFICATION === "true";
  const claims = await verifyPrivyAccessToken(payload.accessToken);
  if (strict && !claims) {
    return NextResponse.json(
      { error: "Privy verification required. Provide valid accessToken and PRIVY_APP_SECRET." },
      { status: 401 },
    );
  }
  const verifiedSubject = claims?.userId || claims?.sub;
  if (verifiedSubject && verifiedSubject !== payload.privyUserId) {
    return NextResponse.json({ error: "Token subject mismatch." }, { status: 401 });
  }
  const profile = await ensureUserAndChannel(payload);
  await createSession({
    privyUserId: payload.privyUserId,
    userId: profile.user.id,
    channelId: profile.channel.id,
  });
  return NextResponse.json({ ok: true, channelSlug: profile.channel.slug });
}

export async function DELETE() {
  const { clearSession } = await import("../../../../lib/auth/session");
  await clearSession();
  return NextResponse.json({ ok: true });
}
