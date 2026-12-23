import { NextResponse } from "next/server";
import { recordPreorder } from "../../../lib/db/repositories";
import { enforceRateLimit } from "../../../lib/rateLimit";

export async function POST(req) {
  const rl = await enforceRateLimit(req, { route: "preorder", limit: 10, windowMs: 60_000 });
  if (!rl.allowed) return rl.response;

  const data = await req.formData();
  await recordPreorder({
    name: String(data.get("name") || ""),
    email: String(data.get("email") || ""),
    organization: String(data.get("organization") || ""),
  });
  return NextResponse.redirect(new URL("/preorder?submitted=1", req.url));
}
