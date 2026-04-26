import { NextResponse } from "next/server";
import { recordPreorder } from "../../../lib/db/repositories";

export async function POST(req) {
  const data = await req.formData();
  await recordPreorder({
    name: String(data.get("name") || ""),
    email: String(data.get("email") || ""),
    organization: String(data.get("organization") || ""),
  });
  return NextResponse.redirect(new URL("/preorder?submitted=1", req.url));
}
