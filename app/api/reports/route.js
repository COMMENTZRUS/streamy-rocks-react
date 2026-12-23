import { NextResponse } from "next/server";
import { z } from "zod";
import { getSession } from "../../../lib/auth/session";
import { createContentReport } from "../../../lib/db/repositories";
import { enforceRateLimit } from "../../../lib/rateLimit";

const schema = z.object({
  targetType: z.enum(["video", "channel", "user"]),
  targetId: z.string().trim().min(1).max(200),
  reason: z.string().trim().min(3).max(500),
  notes: z.string().trim().max(2000).optional().default(""),
});

export async function POST(req) {
  const rl = await enforceRateLimit(req, { route: "report", limit: 20, windowMs: 60_000 });
  if (!rl.allowed) return rl.response;

  let raw;
  try {
    raw = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload" }, { status: 400 });
  }

  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || "Invalid report payload" },
      { status: 400 },
    );
  }
  const body = parsed.data;
  const session = await getSession();
  const report = await createContentReport({
    reporterPrivyUserId: session?.privyUserId || "",
    targetType: body.targetType,
    targetId: body.targetId,
    reason: body.reason,
    notes: body.notes,
  });
  return NextResponse.json({ ok: true, id: report.id });
}
