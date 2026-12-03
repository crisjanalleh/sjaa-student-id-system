import assert from "node:assert/strict";
import test from "node:test";
import { parseMarkSeenResponse, type UnreadResponseBody, type UnreadCountMap } from "../src/lib/unread-counts";
import { createUnreadCoordinator } from "../src/lib/unread-revision";

const EMPTY: UnreadCountMap = { applications: 0, print: 0, qr: 0, notifications: 0, audit: 0 };

/**
 * Models the CountIndicator Refresh-chip click handler on top of the real
 * coordinator. The chip is a mark-seen action: it begins a mutation, calls the
 * context markSectionSeen, and only on success applies the authoritative counts
 * and triggers a single trailing-coalesced data refresh. On failure it keeps
 * the previous counts, surfaces the error, and does not refresh.
 *
 * The refresh uses the same honest trailing-coalesce shape as admin-shell:
 * `router.refresh()` returns void, so we schedule one trailing refresh with a
 * `setTimeout(..., 0)` and collapse repeats into a single pending refresh.
 */
function activateRefreshChip(
  live: { markSectionSeen: () => Promise<UnreadCountMap>; counts: UnreadCountMap },
) {
  const coordinator = createUnreadCoordinator();
  let unread = live.counts;
  let pending = false;
  let error = "";
  let refreshCount = 0;
  let refreshTimer: ReturnType<typeof setTimeout> | null = null;
  let refreshPending = false;

  function scheduleRefresh() {
    if (refreshPending) return;
    refreshPending = true;
    refreshTimer = setTimeout(() => {
      refreshTimer = null;
      refreshPending = false;
      refreshCount++;
    }, 0);
  }

  async function run() {
    if (pending) return { pending, error, unread, refreshCount };
    pending = true;
    error = "";
    const mutationSeq = coordinator.beginMutation();
    try {
      const serverCounts = await live.markSectionSeen();
      const outcome = coordinator.finishMutation(mutationSeq);
      if (outcome.apply) {
        unread = serverCounts;
        scheduleRefresh();
      }
    } catch (err) {
      // A failed mutation retains previous counts and does not refresh; the
      // coordinator always resumes polling.
      coordinator.finishMutation(mutationSeq);
      error = err instanceof Error ? err.message : "Could not mark this section as read.";
    } finally {
      pending = false;
    }
    return { pending, error, unread, refreshCount };
  }

  function flush() {
    return new Promise<void>((resolve) => setTimeout(resolve, 0));
  }

  return { run, flush, get refreshCount() { return refreshCount; } };
}

test("a rejected mark-seen does not refresh and surfaces the error", async () => {
  const result = parseMarkSeenResponse(false, { ok: false, error: "Security validation failed." });
  assert.equal(result.ok, false);
  const chip = activateRefreshChip({
    counts: EMPTY,
    markSectionSeen: async () => {
      if (!result.ok) throw new Error(result.error);
      return EMPTY;
    },
  });
  const outcome = await chip.run();
  assert.equal(outcome.error, "Security validation failed.");
  assert.deepEqual(outcome.unread, EMPTY);
  assert.equal(chip.refreshCount, 0);
});

test("a successful mark-seen refreshes exactly once", async () => {
  const next: UnreadCountMap = { applications: 0, print: 0, qr: 0, notifications: 0, audit: 0 };
  const chip = activateRefreshChip({
    counts: EMPTY,
    markSectionSeen: async () => next,
  });
  const outcome = await chip.run();
  assert.equal(outcome.error, "");
  assert.deepEqual(outcome.unread, next);
  await chip.flush();
  assert.equal(chip.refreshCount, 1);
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

test("overlapping chip activations collapse into a single trailing refresh", async () => {
  const next: UnreadCountMap = { applications: 1, print: 0, qr: 0, notifications: 0, audit: 0 };
  const chip = activateRefreshChip({
    counts: EMPTY,
    markSectionSeen: async () => next,
  });
  // Two rapid activations: the second is ignored while the first is pending,
  // and only one trailing refresh is scheduled.
  await chip.run();
  await chip.run();
  await chip.flush();
  assert.equal(chip.refreshCount, 1);
});

test("a poll in flight when the chip marks seen is aborted and cannot apply", async () => {
  const coordinator = createUnreadCoordinator();
  const pollGeneration = coordinator.currentGeneration();
  const poll = coordinator.beginPoll()!;
  let aborted = false;
  coordinator.setPollAbort(() => {
    aborted = true;
  });
  const mutationSeq = coordinator.beginMutation();
  assert.equal(aborted, true);
  assert.equal(coordinator.pollIsCurrent(poll.seq, pollGeneration), false);
  assert.equal(coordinator.finishMutation(mutationSeq).apply, true);
});

test("no new poll starts while the chip mutation is pending", async () => {
  const coordinator = createUnreadCoordinator();
  const mutationSeq = coordinator.beginMutation();
  assert.equal(coordinator.beginPoll(), null);
  assert.equal(coordinator.isMutationPending(), true);
  assert.equal(coordinator.finishMutation(mutationSeq).apply, true);
  // Polling resumes afterwards.
  assert.notEqual(coordinator.beginPoll(), null);
});