import { and, eq, lt, sql } from "drizzle-orm";
import { db } from "@/db";
import { rateLimits } from "@/db/schema";

export type RateLimitResult = {
  allowed: boolean;
  count: number;
  remaining: number;
  retryAfterSeconds: number;
};

// Upper bounds keep a misconfigured caller from creating pathological counters.
const MAX_KEY_LEN = 200;
const MAX_LIMIT = 1_000_000;
const MAX_WINDOW_SECONDS = 86_400; // 1 day

function assertValidParams(key: string, limit: number, windowSeconds: number): void {
  if (typeof key !== "string" || key.length === 0 || key.length > MAX_KEY_LEN) {
    throw new Error("Rate-limit key must be a non-empty string within the bounded length.");
  }
  if (!Number.isSafeInteger(limit) || limit <= 0 || limit > MAX_LIMIT) {
    throw new Error("Rate-limit limit must be a positive safe integer within bounds.");
  }
  if (!Number.isSafeInteger(windowSeconds) || windowSeconds <= 0 || windowSeconds > MAX_WINDOW_SECONDS) {
    throw new Error("Rate-limit windowSeconds must be a positive safe integer within bounds.");
  }
}

function currentWindowStart(now: Date, windowSeconds: number): Date {
  return new Date(
    Math.floor(now.getTime() / 1000 / windowSeconds) * windowSeconds * 1000,
  );
}

export async function rateLimitHit(
  key: string,
  limit: number,
  windowSeconds: number,
): Promise<RateLimitResult> {
  assertValidParams(key, limit, windowSeconds);
  const now = new Date();
  const windowStart = currentWindowStart(now, windowSeconds);
  const count = await db.transaction(async (tx) => {
    await tx
      .insert(rateLimits)
      .values({ key, count: 1, windowStart })
      .onDuplicateKeyUpdate({
        set: {
          count: sql`IF(window_start = VALUES(window_start), count + 1, 1)`,
          windowStart: sql`VALUES(window_start)`,
        },
      });

    const rows = await tx
      .select({ count: rateLimits.count })
      .from(rateLimits)
      .where(eq(rateLimits.key, key))
      .limit(1);
    if (!rows[0]) throw new Error("Rate-limit counter disappeared during increment");
    return rows[0].count;
  });
  const retryAfterSeconds = Math.max(
    1,
    Math.ceil((windowStart.getTime() + windowSeconds * 1000 - now.getTime()) / 1000),
  );

  return {
    allowed: count <= limit,
    count,
    remaining: Math.max(0, limit - count),
    retryAfterSeconds,
  };
}

export async function rateLimitPeek(
  key: string,
  windowSeconds: number,
): Promise<{ count: number }> {
  assertValidParams(key, 1, windowSeconds);
  const windowStart = currentWindowStart(new Date(), windowSeconds);
  const rows = await db
    .select({ count: rateLimits.count })
    .from(rateLimits)
    .where(and(eq(rateLimits.key, key), eq(rateLimits.windowStart, windowStart)))
    .limit(1);
  return { count: rows[0]?.count ?? 0 };
}

export async function resetRateLimit(key: string): Promise<void> {
  assertValidParams(key, 1, 1);
  await db.delete(rateLimits).where(eq(rateLimits.key, key));
}

// ---------------------------------------------------------------------------
// Deterministic, throttled, bounded cleanup.
//
// The previous 2% random trigger fired unpredictably and only from one route.
// Instead, cleanup runs at most once per process per interval, is triggered
// from normal request activity via maybeCleanupRateLimits(), and deletes only
// rows whose window has been expired for longer than the retention cutoff —
// never an unbounded table-wide scan on every request. Failures are logged but
// never propagated to the user request.
// ---------------------------------------------------------------------------
const CLEANUP_INTERVAL_MS = 10 * 60 * 1000; // at most once per 10 minutes per process
const RETENTION_MS = 2 * 24 * 60 * 60 * 1000; // keep 2 days of expired windows
const CLEANUP_BATCH_LIMIT = 5000; // bound each delete so a huge backlog is drained gradually

const cleanupState = globalThis as typeof globalThis & {
  __sjaaRateLimitCleanup?: { lastRun: number; running: boolean };
};
const state = (cleanupState.__sjaaRateLimitCleanup ??= { lastRun: 0, running: false });

/**
 * Fire-and-forget cleanup, reachable from any request path. Throttled to at most
 * once per interval per process and never concurrent with itself. Returns the
 * in-flight promise (or null when skipped) so tests can await deterministically.
 */
export function maybeCleanupRateLimits(now = Date.now()): Promise<void> | null {
  if (state.running) return null;
  if (now - state.lastRun < CLEANUP_INTERVAL_MS) return null;
  state.running = true;
  state.lastRun = now;
  const run = (async () => {
    try {
      const cutoff = new Date(now - RETENTION_MS);
      await db.delete(rateLimits).where(lt(rateLimits.windowStart, cutoff)).limit(CLEANUP_BATCH_LIMIT);
    } catch (error) {
      // Non-fatal and observable; never leak key material.
      console.error(
        "Rate-limit cleanup failed:",
        error instanceof Error ? error.message : error,
      );
    } finally {
      state.running = false;
    }
  })();
  return run;
}