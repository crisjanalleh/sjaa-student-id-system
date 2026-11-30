import assert from "node:assert/strict";
import test from "node:test";
import { db, pool } from "@/db";
import { rateLimits } from "@/db/schema";

// This file must be launched with:
//   NODE_ENV=production APP_SECRET=<64+ hex> TRUSTED_PROXY=false
//   SETUP_SECRET=<non-empty> DATABASE_URL=<mysql://.../_test>
// so that `config` (a module-load-time singleton) evaluates with isProduction=true
// and trustedProxy=false before the route modules are imported.
//
// The fail-closed path returns before rateLimitHit runs, so no database write is
// expected. We prove that by counting rateLimits rows before and after.

const testUrl = process.env.TEST_DATABASE_URL;
const effectiveDbUrl = process.env.DATABASE_URL;
if (!testUrl) {
  throw new Error("TEST_DATABASE_URL is required. Set it to a local MySQL test database (name must end in '_test').");
}
if (effectiveDbUrl !== testUrl) {
  throw new Error("DATABASE_URL must equal TEST_DATABASE_URL before any @/db-dependent module is imported.");
}
if (!testUrl.endsWith("_test")) {
  throw new Error("TEST_DATABASE_URL must name a test database ending in '_test'.");
}

async function rateLimitRowCount(prefix: string): Promise<number> {
  const rows = await db.select({ key: rateLimits.key }).from(rateLimits);
  return rows.filter((r) => String(r.key).startsWith(prefix)).length;
}

async function assertFailClosed(POST: (req: Request) => Promise<Response>, prefix: string): Promise<void> {
  const before = await rateLimitRowCount(prefix);
  const res = await POST(new Request("http://localhost:3000/api/test", { method: "POST" }));
  assert.equal(res.status, 503, "unidentified production request must fail closed with 503");
  assert.equal(res.headers.get("retry-after"), "10", "retry-after must be advertised");
  assert.equal(res.headers.get("cache-control"), "no-store", "cache-control must be no-store");
  const body = await res.json();
  assert.equal(body.ok, false);
  assert.equal(typeof body.error, "string");
  const after = await rateLimitRowCount(prefix);
  assert.equal(before, 0, "no pre-existing unknown rate-limit rows");
  assert.equal(after, 0, "no unknown rate-limit bucket was incremented");
}

test("login: production + unavailable identity fails closed before any rate-limit bucket", async () => {
  const POST = (await import("../src/app/api/admin/login/route")).POST;
  await assertFailClosed(POST, "login:");
});

test("setup: production + unavailable identity fails closed before the setup bucket", async () => {
  if (!process.env.SETUP_SECRET) {
    // setup returns 403 "disabled" without SETUP_SECRET; skip the fail-closed path.
    console.log("SKIP: SETUP_SECRET not configured");
    return;
  }
  const POST = (await import("../src/app/api/setup/route")).POST;
  await assertFailClosed(POST, "setup:");
});

test.after(async () => {
  await pool.end();
});
