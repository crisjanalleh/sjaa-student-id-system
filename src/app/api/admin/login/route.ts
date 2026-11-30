import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db } from "@/db";
import { adminUsers } from "@/db/schema";
import { audit } from "@/lib/audit";
import {
  ADMIN_COOKIE,
  cookieBase,
  createAdminSession,
  destroyAdminSession,
} from "@/lib/auth";
import { config } from "@/lib/config";
import { hashIp, hashPassword, randomToken, sha256Hex, verifyPassword } from "@/lib/crypto";
import { rateLimitHit, resetRateLimit } from "@/lib/rate-limit";
import {
  clientIp,
  hasClientIdentity,
  readJsonObjectBounded,
  RequestBodyTooLargeError,
  serviceUnavailable,
  tooManyRequests,
  userAgent,
} from "@/lib/request";
import { cleanText } from "@/lib/validate";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const GENERIC_FAILURE = "Invalid username or password.";
// Cached as a Promise so concurrent first-time unknown-user requests share one
// hash instead of each computing a dummy. Cleared on rejection so a transient
// failure does not permanently poison the cache.
let dummyHashPromise: Promise<string> | null = null;

function getDummyHash(): Promise<string> {
  if (!dummyHashPromise) {
    dummyHashPromise = hashPassword(randomToken(12)).catch((error: unknown) => {
      dummyHashPromise = null;
      throw error;
    });
  }
  return dummyHashPromise;
}

function json(status: number, body: Record<string, unknown>) {
  return NextResponse.json(body, { status });
}

export async function POST(req: Request) {
  const ip = clientIp(req);
  const identified = hasClientIdentity(ip);

  // Production fail-closed: without a trusted proxy the client identity is
  // unavailable. Refuse sign-in before consuming any IP or account rate-limit
  // bucket and before password verification, so unidentified clients never
  // share one global bucket. Local development keeps a practical per-client
  // bucket keyed on the shared "unknown"/"local" identity.
  if (config.isProduction && !identified) {
    return serviceUnavailable("Sign-in is temporarily unavailable. Please try again later.");
  }

  const ipKey = `login:ip:${hashIp(ip)}`;

  // Per-IP volumetric throttle. Always applied (unidentified local dev clients
  // share the "unknown" bucket, which is acceptable for local use).
  const ipLimit = await rateLimitHit(ipKey, 10, 900);
  if (!ipLimit.allowed) {
    return tooManyRequests(ipLimit.retryAfterSeconds, "Too many sign-in attempts. Please try again later.");
  }

  let body: Record<string, unknown>;
  try {
    body = await readJsonObjectBounded(req, 16 * 1024);
  } catch (error) {
    if (error instanceof RequestBodyTooLargeError) {
      return json(413, { ok: false, error: "Sign-in request is too large." });
    }
    return json(400, { ok: false, error: "Malformed request." });
  }

  const username = cleanText(body.username).slice(0, 64);
  const password = typeof body.password === "string" ? body.password.slice(0, 128) : "";
  if (!username || !password) {
    return json(422, { ok: false, error: GENERIC_FAILURE });
  }

  // Per-(account, client) throttle. The previous global per-username bucket let
  // any unauthenticated client lock out a known administrator by exhausting five
  // attempts from arbitrary sources. Keying on (username, client identity) means
  // an attacker can only throttle their own view of that account, while the
  // per-IP bucket still bounds volumetric guessing. Usernames are hashed into
  // the key and never leaked.
  //
  // In production without a trusted proxy the client identity is unavailable;
  // rather than collapsing every client into one shared account bucket (which
  // would re-introduce the global lockout), we fail closed for the per-account
  // layer and rely on the per-IP bucket plus generic failure. Local development
  // keeps the per-account bucket keyed on the shared "unknown" identity so the
  // developer is not locked out of their own machine.
  const userKey = identified
    ? `login:user:${sha256Hex(username.toLowerCase()).slice(0, 24)}:${hashIp(ip)}`
    : config.isProduction
      ? null
      : `login:user:${sha256Hex(username.toLowerCase()).slice(0, 24)}:local`;
  if (userKey) {
    const userLimit = await rateLimitHit(userKey, 5, 900);
    if (!userLimit.allowed) {
      return tooManyRequests(userLimit.retryAfterSeconds, "Too many sign-in attempts. Please try again later.");
    }
  }

  const rows = await db
    .select()
    .from(adminUsers)
    .where(eq(adminUsers.username, username))
    .limit(1);
  const admin = rows[0];

  // Hash against a throwaway value for unknown users so response time does not reveal which usernames exist.
  const passwordOk = await verifyPassword(
    password,
    admin?.passwordHash ?? (await getDummyHash()),
  );
  if (!admin || !admin.isActive || !passwordOk) {
    await audit({
      action: "auth.login_failed",
      entityType: "admin",
      metadata: { username },
      ip,
    });
    return json(401, { ok: false, error: GENERIC_FAILURE });
  }

  // Session fixation defense: discard any current session before issuing a
  // brand-new, server-side session with a fresh CSRF token.
  await destroyAdminSession();
  const token = await createAdminSession(admin.id, req, ip, userAgent(req));

  await db
    .update(adminUsers)
    .set({ lastLoginAt: new Date(), updatedAt: new Date() })
    .where(eq(adminUsers.id, admin.id));
  // A successful login resets only the applicable account/client bucket; the
  // per-IP volumetric bucket is intentionally NOT reset so a successful login
  // cannot be used to clear an IP's accumulated failure count.
  if (userKey) await resetRateLimit(userKey);
  await audit({
    adminId: admin.id,
    action: "auth.login_success",
    entityType: "admin",
    entityId: admin.id,
    ip,
  });

  const res = NextResponse.json({ ok: true, redirect: "/admin" }, { status: 200 });
  res.cookies.set(ADMIN_COOKIE, token, {
    ...cookieBase(),
    maxAge: config.sessionAbsoluteHours * 3600,
  });
  return res;
}
