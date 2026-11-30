import assert from "node:assert/strict";
import test from "node:test";
import { eq } from "drizzle-orm";
import { db, pool } from "@/db";
import { rateLimits } from "@/db/schema";
import {
  rateLimitHit,
  rateLimitPeek,
  resetRateLimit,
  maybeCleanupRateLimits,
} from "@/lib/rate-limit";

const testUrl = process.env.TEST_DATABASE_URL;
const effectiveDbUrl = process.env.DATABASE_URL;
if (!testUrl) {
  throw new Error("TEST_DATABASE_URL is required. Set it to a local MySQL test database (name must end in '_test').");
}
if (effectiveDbUrl !== testUrl) {
  throw new Error("DATABASE_URL must equal TEST_DATABASE_URL before any @/db-dependent module is imported.");
}

async function clearAll() {
  await db.delete(rateLimits);
}

test.after(async () => {
  await clearAll();
  await pool.end();
});

test("rateLimitHit: invalid key rejected", async () => {
  await assert.rejects(() => rateLimitHit("", 5, 60), /key must be a non-empty string/);
  await assert.rejects(() => rateLimitHit("x".repeat(201), 5, 60), /key must be a non-empty string/);
});

test("rateLimitHit: invalid limit rejected", async () => {
  await assert.rejects(() => rateLimitHit("k", 0, 60), /limit must be a positive safe integer/);
  await assert.rejects(() => rateLimitHit("k", -1, 60), /limit must be a positive safe integer/);
  await assert.rejects(() => rateLimitHit("k", 1.5, 60), /limit must be a positive safe integer/);
});

test("rateLimitHit: invalid window rejected", async () => {
  await assert.rejects(() => rateLimitHit("k", 5, 0), /windowSeconds must be a positive safe integer/);
  await assert.rejects(() => rateLimitHit("k", 5, 100_000), /windowSeconds must be a positive safe integer/);
});

test("rateLimitHit: allowed up to limit then rejected", async () => {
  await clearAll();
  const key = "test:allowed";
  const results = [];
  for (let i = 0; i < 3; i++) results.push(await rateLimitHit(key, 3, 60));
  assert.deepEqual(results.map((r) => r.allowed), [true, true, true]);
  assert.deepEqual(results.map((r) => r.count), [1, 2, 3]);
  assert.deepEqual(results.map((r) => r.remaining), [2, 1, 0]);
  const fourth = await rateLimitHit(key, 3, 60);
  assert.equal(fourth.allowed, false);
  assert.equal(fourth.count, 4);
  assert.equal(fourth.remaining, 0);
  assert.ok(fourth.retryAfterSeconds >= 1);
  await resetRateLimit(key);
});

test("rateLimitHit: concurrent increments are atomic and correct", async () => {
  await clearAll();
  const key = "test:concurrent";
  const limit = 1000;
  const results = await Promise.all(
    Array.from({ length: 50 }, () => rateLimitHit(key, limit, 60)),
  );
  const counts = results.map((r) => r.count).sort((a, b) => a - b);
  // 50 concurrent increments must yield the unique set 1..50 with no duplicates.
  assert.deepEqual(counts, Array.from({ length: 50 }, (_, i) => i + 1));
  const peeked = await rateLimitPeek(key, 60);
  assert.equal(peeked.count, 50);
  await resetRateLimit(key);
});

test("rateLimitPeek: returns 0 for unknown key", async () => {
  await clearAll();
  const peeked = await rateLimitPeek("test:missing", 60);
  assert.equal(peeked.count, 0);
});

test("resetRateLimit: clears the counter", async () => {
  await clearAll();
  const key = "test:reset";
  await rateLimitHit(key, 5, 60);
  assert.equal((await rateLimitPeek(key, 60)).count, 1);
  await resetRateLimit(key);
  assert.equal((await rateLimitPeek(key, 60)).count, 0);
});

test("fixed-window rollover: a new window starts counting from 1", async () => {
  await clearAll();
  const key = "test:window";
  // Use a 1-second window so the next window is reached quickly.
  const first = await rateLimitHit(key, 5, 1);
  assert.equal(first.count, 1);
  // Wait for the window to roll over.
  await new Promise((r) => setTimeout(r, 1100));
  const second = await rateLimitHit(key, 5, 1);
  assert.equal(second.count, 1, "count resets to 1 in a new window");
  assert.equal(second.allowed, true);
  await resetRateLimit(key);
});

test("maybeCleanupRateLimits: deletes only expired windows, bounded", async () => {
  await clearAll();
  // Insert an old (expired) row and a fresh row directly.
  const now = Date.now();
  const oldWindow = new Date(now - 3 * 24 * 60 * 60 * 1000); // 3 days old
  const freshWindow = new Date(Math.floor(now / 1000 / 60) * 60 * 1000);
  await db.insert(rateLimits).values({ key: "test:old", count: 1, windowStart: oldWindow });
  await db.insert(rateLimits).values({ key: "test:fresh", count: 1, windowStart: freshWindow });
  await maybeCleanupRateLimits();
  // The throttled cleanup may skip if it ran recently in this process; force by
  // checking the contract: old row is eligible for deletion, fresh row remains.
  const remaining = await db.select({ key: rateLimits.key }).from(rateLimits);
  const keys = remaining.map((r) => r.key);
  assert.ok(!keys.includes("test:old"), "expired row should be cleaned up");
  assert.ok(keys.includes("test:fresh"), "fresh row must remain");
  await clearAll();
});