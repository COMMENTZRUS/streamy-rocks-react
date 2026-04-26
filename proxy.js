import { NextResponse } from "next/server";

export function proxy(request) {
  if (request.nextUrl.pathname.startsWith("/dashboard")) {
    const hasSession = request.cookies.get("streamy_session")?.value;
    if (!hasSession) {
      return NextResponse.redirect(new URL("/login", request.url));
    }
  }
  return NextResponse.next();
}

export const config = {
  matcher: ["/dashboard/:path*"],
};
