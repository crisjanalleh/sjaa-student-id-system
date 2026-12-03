import assert from "node:assert/strict";
import test from "node:test";
import { parseMarkSeenResponse, type UnreadResponseBody, type UnreadCountMap } from "../src/lib/unread-counts";

const EMPTY: UnreadCountMap = { applications: 0, print: 0, qr: 0, notifications: 0, audit: 0 };

/**
 * Models the CountIndicator Refresh-chip click handler. The chip is a mark-seen
 * action: it calls the context markSectionSeen, and only on success reloads the
 * page data. On failure it keeps the counts, surfaces the error, and does not
 * pretend to refresh.
 */
function activateRefreshChip(
  live: { markSectionSeen: () => Promise<void>; refreshData: () => void },
  currentUnread: UnreadCountMap,
) {
  let pending = false;
  let error = "";
  let refreshed = false;
  async function run() {
    if (pending) return { pending, error, refreshed, unread: currentUnread };
    pending = true;
    error = "";
    try {
      await live.markSectionSeen();
      live.refreshData();
      refreshed = true;
    } catch (err) {
      error = err instanceof Error ? err.message : "Could not mark this section as read.";
    } finally {
      pending = false;
    }
    return { pending, error, refreshed, unread: currentUnread };
  }
  return { run };
}

test("a rejected mark-seen does not refresh and surfaces the error", async () => {
  const result = parseMarkSeenResponse(false, { ok: false, error: "Security validation failed." });
  assert.equal(result.ok, false);
  const live = {
    markSectionSeen: async () => {
      if (!result.ok) throw new Error(result.error);
    },
    refreshData: () => {
      throw new Error("refreshData must not run after a failed mark-seen");
    },
  };
  const chip = activateRefreshChip(live, EMPTY);
  const outcome = await chip.run();
  assert.equal(outcome.refreshed, false);
  assert.match(outcome.error, /Security validation failed/);
  assert.deepEqual(outcome.unread, EMPTY);
});

test("a successful mark-seen refreshes exactly once", async () => {
  let refreshCount = 0;
  const live = {
    markSectionSeen: async () => {},
    refreshData: () => {
      refreshCount++;
    },
  };
  const chip = activateRefreshChip(live, EMPTY);
  const outcome = await chip.run();
  assert.equal(outcome.refreshed, true);
  assert.equal(refreshCount, 1);
  assert.equal(outcome.error, "");
});

test("a malformed success payload is treated as a failure by the mark-seen path", () => {
  const result = parseMarkSeenResponse(true, { ok: true, counts: { applications: 1 } });
  assert.equal(result.ok, false);
});

test("a non-2xx response with a JSON error body keeps the server message", () => {
  const body: UnreadResponseBody = { ok: false, error: "Unknown section." };
  const result = parseMarkSeenResponse(false, body);
  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.error, "Unknown section.");
});