import { NextResponse, type NextRequest } from "next/server";
import { isTunneledRequest } from "@/lib/public-url";

/**
 * Requests that arrive through the public tunnel (Cloudflare adds these
 * headers) may only reach the student-facing pages. The admin area, setup
 * and every admin API stay reachable from this computer only.
 *
 * This is a defense-in-depth routing layer, not edge authentication. The
 * trusted-ingress contract (origin reachable only via the trusted proxy that
 * overwrites the client-IP header) is documented in README.md / .env.example.
 */
const PUBLIC_EXACT = new Set([
  "/",
  "/apply",
  "/acknowledge",
  "/favicon.ico",
  "/icon.png",
  "/apple-icon.png",
  "/api/apply",
  "/api/apply/keepalive",
  "/api/health",
  "/api/notifications/acknowledge",
]);
const PUBLIC_PREFIXES = ["/_next/", "/__nextjs", "/apply/"];

export function proxy(req: NextRequest) {
  const tunneled = isTunneledRequest(req.headers);
  if (!tunneled) return NextResponse.next();

  const { pathname } = req.nextUrl;
  if (PUBLIC_EXACT.has(pathname) || PUBLIC_PREFIXES.some((prefix) => pathname.startsWith(prefix))) {
    return NextResponse.next();
  }
  return new NextResponse("Not found", {
    status: 404,
    headers: { "cache-control": "no-store", "content-type": "text/plain; charset=utf-8" },
  });
}
