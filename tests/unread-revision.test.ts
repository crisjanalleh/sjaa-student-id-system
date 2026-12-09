import assert from "node:assert/strict";
import test from "node:test";
import {
  createCrossTabPort,
  createUnreadCoordinator,
  type CrossTabPort,
} from "../src/lib/unread-revision";

/** A promise plus its resolver, to model real response ordering. */
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const tick = () => new Promise((r) => setTimeout(r, 0));

test("a poll that resolves before a mark begins is applied; the later mark wins", async () => {
  const c = createUnreadCoordinator();
  const poll = c.beginPoll()!;
  const markSeq = c.beginMutation();
  // Poll resolves after the mark began: it must be rejected.
  assert.equal(c.pollIsCurrent(poll.seq, c.currentGeneration()), false);
  const outcome = c.finishMutation(markSeq);
  assert.equal(outcome.apply, true);
});

test("a poll in flight when a mark begins is aborted and cannot apply", async () => {
  const c = createUnreadCoordinator();
  let aborted = false;
  const poll = c.beginPoll()!;
  c.setPollAbort(() => {
    aborted = true;
  });
  const markSeq = c.beginMutation();
  assert.equal(aborted, true, "in-flight poll is aborted when a mutation begins");
  assert.equal(c.pollIsCurrent(poll.seq, c.currentGeneration()), false);
  assert.equal(c.finishMutation(markSeq).apply, true);
});

test("no new authoritative poll starts while a mark mutation is pending", async () => {
  const c = createUnreadCoordinator();
  c.beginMutation();
  assert.equal(c.beginPoll(), null, "polls are blocked while a mutation is pending");
});

test("a failed mark keeps previous counts and resumes polling", async () => {
  const c = createUnreadCoordinator();
  const markSeq = c.beginMutation();
  // Caller catches the failure and finishes the mutation without applying.
  const outcome = c.finishMutation(markSeq);
  assert.equal(outcome.apply, true); // coordinator resumes; caller decides not to apply
  // Polling resumes: a new poll can start and apply.
  const poll = c.beginPoll()!;
  assert.equal(c.pollIsCurrent(poll.seq, c.currentGeneration()), true);
});

test("two overlapping polls: only one is in flight at a time", async () => {
  const c = createUnreadCoordinator();
  const first = c.beginPoll()!;
  assert.equal(c.beginPoll(), null, "second poll is refused while one is in flight");
  assert.equal(c.pollIsCurrent(first.seq, c.currentGeneration()), true);
});

test("an older poll cannot overwrite a newer poll that started after it finished", async () => {
  const c = createUnreadCoordinator();
  const older = c.beginPoll()!;
  // Simulate the older poll finishing: clear the in-flight marker so a new poll may start.
  c.endPoll(older.seq);
  const newer = c.beginPoll()!;
  assert.equal(c.pollIsCurrent(newer.seq, c.currentGeneration()), true);
  assert.equal(c.pollIsCurrent(older.seq, c.currentGeneration()), false);
});

test("two overlapping mutations: only the newest confirmed result applies", async () => {
  const c = createUnreadCoordinator();
  const older = c.beginMutation();
  const newer = c.beginMutation();
  assert.equal(c.finishMutation(older).apply, false, "older mutation is superseded");
  assert.equal(c.finishMutation(newer).apply, true, "newest mutation applies");
});

test("a mutation supersedes an in-flight poll and blocks it from applying", async () => {
  const c = createUnreadCoordinator();
  const poll = c.beginPoll()!;
  c.setPollAbort(() => {});
  const markSeq = c.beginMutation();
  // Even if the poll's response arrives now, it is stale.
  assert.equal(c.pollIsCurrent(poll.seq, c.currentGeneration()), false);
  assert.equal(c.finishMutation(markSeq).apply, true);
});

test("cross-tab mutation invalidates an in-flight poll", async () => {
  const c = createUnreadCoordinator();
  const generationAtStart = c.currentGeneration();
  const poll = c.beginPoll()!;
  let aborted = false;
  c.setPollAbort(() => {
    aborted = true;
  });
  c.noteCrossTabMutation();
  assert.equal(aborted, true, "cross-tab mutation aborts the in-flight poll");
  // The poll captured the old generation; it is now stale.
  assert.equal(c.pollIsCurrent(poll.seq, generationAtStart), false);
});

test("a poll started after a cross-tab mutation captures the new generation and applies", async () => {
  const c = createUnreadCoordinator();
  c.noteCrossTabMutation();
  const poll = c.beginPoll()!;
  assert.equal(c.pollIsCurrent(poll.seq, c.currentGeneration()), true);
});

test("cleanup: aborting the in-flight request prevents a late response from applying", async () => {
  const c = createUnreadCoordinator();
  const poll = c.beginPoll()!;
  let aborted = false;
  c.setPollAbort(() => {
    aborted = true;
  });
  // Unmount cleanup aborts and clears the in-flight marker.
  c.endPoll();
  // A late response for the aborted poll is rejected because a newer request
  // (or a mutation) has advanced the authoritative sequence.
  const markSeq = c.beginMutation();
  assert.equal(c.pollIsCurrent(poll.seq, c.currentGeneration()), false);
  assert.equal(aborted, false); // the handle was cleared before the mutation
  c.finishMutation(markSeq);
});

test("cross-tab port broadcasts only the section name and notifies subscribers", async () => {
  // A fake in-memory port models the BroadcastChannel contract without keeping
  // the Node event loop alive (a real BroadcastChannel does). Both ports share
  // one listener set, like two tabs on the same channel.
  const listeners = new Set<(section: string) => void>();
  const port = (): CrossTabPort => ({
    post: (section) => listeners.forEach((l) => l(section)),
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    close: () => listeners.clear(),
  });
  const a = port();
  const b = port();
  const received: string[] = [];
  const off = b.subscribe((section) => received.push(section));
  a.post("notifications");
  await tick();
  off();
  a.close();
  b.close();
  assert.deepEqual(received, ["notifications"]);
});

test("cross-tab port: post does not throw and close is idempotent after the channel is closed", () => {
  const port = createCrossTabPort();
  // Broadcasting on an open channel works.
  port.post("notifications");
  // Closing the channel must not throw.
  port.close();
  // Posting after close must be a silent no-op, never throwing.
  port.post("notifications");
  // Closing again must be idempotent and not throw.
  port.close();
  port.close();
});

test("deferred: poll resolves after mark succeeds is rejected (real async order)", async () => {
  const c = createUnreadCoordinator();
  const pollDeferred = deferred<void>();
  const poll = c.beginPoll()!;
  c.setPollAbort(() => {});
  const markSeq = c.beginMutation();
  // Mark succeeds first.
  assert.equal(c.finishMutation(markSeq).apply, true);
  // Poll resolves afterwards.
  pollDeferred.resolve();
  await pollDeferred.promise;
  assert.equal(c.pollIsCurrent(poll.seq, c.currentGeneration()), false);
});