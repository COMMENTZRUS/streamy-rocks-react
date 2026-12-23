import { NextResponse } from "next/server";
import { z } from "zod";
import { clearSession, createSession } from "../../../../lib/auth/session";
import { ensureUserAndChannel } from "../../../../lib/db/repositories";
import {
  isDemoLoginEnabled,
  isStrictPrivyRequired,
  verifyPrivyAccessToken,
} from "../../../../lib/auth/privy";
import { enforceRateLimit } from "../../../../lib/rateLimit";

const schema = z.object({
  privyUserId: z.string().trim().min(3).max(160).optional(),
  email: z.string().trim().max(320).optional().default(""),
  wallet: z.string().trim().max(128).optional().default(""),
  accessToken: z.string().trim().max(8192).optional(),
});

export async function POST(req) {
  const rl = await enforceRateLimit(req, { route: "auth_session", limit: 30, windowMs: 60_000 });
  if (!rl.allowed) return rl.response;

  let rawBody;
  try {
    rawBody = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload." }, { status: 400 });
  }

  const parsed = schema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || "Invalid session request." },
      { status: 400 },
    );
  }
  const payload = parsed.data;
  const strict = isStrictPrivyRequired();

  let effectivePrivyUserId = "";
  if (strict) {
    const claims = await verifyPrivyAccessToken(payload.accessToken);
    const verifiedSubject = String(claims?.userId || claims?.sub || "").trim();
    if (!verifiedSubject) {
      return NextResponse.json(
        { error: "Privy verification required. Provide a valid accessToken and configure PRIVY_APP_SECRET." },
        { status: 401 },
      );
    }
    if (payload.privyUserId && payload.privyUserId !== verifiedSubject) {
      return NextResponse.json({ error: "Token subject mismatch." }, { status: 401 });
    }
    effectivePrivyUserId = verifiedSubject;
  } else {
    // Non-production without Privy configured: verify token if provided, otherwise gate behind ENABLE_DEMO_LOGIN=true.
    if (payload.accessToken) {
      const claims = await verifyPrivyAccessToken(payload.accessToken);
      const verifiedSubject = String(claims?.userId || claims?.sub || "").trim();
      if (!verifiedSubject) {
        return NextResponse.json({ error: "Invalid Privy access token." }, { status: 401 });
      }
      if (payload.privyUserId && payload.privyUserId !== verifiedSubject) {
        return NextResponse.json({ error: "Token subject mismatch." }, { status: 401 });
      }
      effectivePrivyUserId = verifiedSubject;
    } else {
      if (!isDemoLoginEnabled()) {
        return NextResponse.json(
          { error: "Demo login is disabled. Configure Privy or set ENABLE_DEMO_LOGIN=true in development." },
          { status: 401 },
        );
      }
      const requested = String(payload.privyUserId || "").trim();
      if (!requested || !requested.startsWith("demo_")) {
        return NextResponse.json(
          { error: "Demo login requires a demo_ user ID." },
          { status: 403 },
        );
      }
      effectivePrivyUserId = requested;
    }
  }

  const profile = await ensureUserAndChannel({
    privyUserId: effectivePrivyUserId,
    email: payload.email,
    wallet: payload.wallet,
  });
  await createSession({
    privyUserId: effectivePrivyUserId,
    userId: profile.user.id,
    channelId: profile.channel.id,
  });
  return NextResponse.json({ ok: true, channelSlug: profile.channel.slug });
}

export async function DELETE() {
  await clearSession();
  return NextResponse.json({ ok: true });
}
