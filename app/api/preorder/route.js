import { NextResponse } from "next/server";
import { z } from "zod";
import { recordPreorder } from "../../../lib/db/repositories";
import { enforceRateLimit } from "../../../lib/rateLimit";

const preorderSchema = z.object({
  name: z.string().trim().min(1, "Name is required").max(120),
  email: z.string().trim().email("Valid email address is required").max(254),
  organization: z.string().trim().max(160).optional().default(""),
});

export async function POST(req) {
  const rl = await enforceRateLimit(req, { route: "preorder", limit: 10, windowMs: 60_000 });
  if (!rl.allowed) return rl.response;

  const ct = req.headers.get("content-type") || "";
  const wantsJson =
    ct.includes("application/json") ||
    (req.headers.get("accept") || "").includes("application/json");

  let raw;
  try {
    if (ct.includes("application/json")) {
      raw = await req.json();
    } else {
      const data = await req.formData();
      raw = {
        name: String(data.get("name") || ""),
        email: String(data.get("email") || ""),
        organization: String(data.get("organization") || ""),
      };
    }
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid request body" }, { status: 400 });
  }

  const parsed = preorderSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json(
      { ok: false, error: parsed.error.issues[0]?.message || "Invalid preorder submission" },
      { status: 400 },
    );
  }

  await recordPreorder(parsed.data);

  if (wantsJson) {
    return NextResponse.json({ ok: true }, { status: 201 });
  }
  return NextResponse.redirect(new URL("/preorder?submitted=1", req.url));
}
