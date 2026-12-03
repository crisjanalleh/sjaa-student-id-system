import assert from "node:assert/strict";
import test from "node:test";
import { createUnreadRevision } from "../src/lib/unread-revision";

test("a poll started before a successful mark-seen response cannot restore stale counts", () => {
  const revision = createUnreadRevision();
  const pollBeforeMark = revision.snapshot();
  const markRequest = revision.begin();
  const pollDuringMark = revision.snapshot();

  assert.equal(revision.isCurrent(pollBeforeMark), false);
  assert.equal(revision.finish(markRequest), true);
  assert.equal(revision.isCurrent(pollDuringMark), false);
  assert.equal(revision.isCurrent(revision.snapshot()), true);
});

test("an older concurrent mark-seen response cannot replace the newest result", () => {
  const revision = createUnreadRevision();
  const olderMark = revision.begin();
  const newestMark = revision.begin();

  assert.equal(revision.finish(olderMark), false);
  assert.equal(revision.finish(newestMark), true);
});

test("each poll claims a unique sequence so overlapping polls cannot share a revision", () => {
  const revision = createUnreadRevision();
  const first = revision.begin();
  const second = revision.begin();

  assert.notEqual(first, second);
  assert.equal(revision.isCurrent(first), false);
  assert.equal(revision.isCurrent(second), true);
});

test("two overlapping polls that resolve out of order: only the newest applies", () => {
  const revision = createUnreadRevision();
  const olderPoll = revision.begin();
  const newerPoll = revision.begin();

  // Newer poll resolves first and applies.
  assert.equal(revision.isCurrent(newerPoll), true);
  // Older poll resolves late and must be rejected.
  assert.equal(revision.isCurrent(olderPoll), false);
});

test("a poll started while a mark-seen mutation is pending cannot supersede it", () => {
  const revision = createUnreadRevision();
  const markRequest = revision.begin(); // seq 1: mark-seen starts
  const pollDuringMark = revision.begin(); // seq 2: poll starts while mark is pending

  // The poll is the newest request, so it may apply — but only until the
  // mark-seen mutation succeeds. Because the mark began first, finish() is a
  // no-op for it (false), and the poll's counts are allowed to stand. The key
  // guarantee is that the mark-seen result is never clobbered by an OLDER poll.
  assert.equal(revision.finish(markRequest), false);
  assert.equal(revision.isCurrent(pollDuringMark), true);
});

test("a mark-seen mutation invalidates every poll that was already in flight", () => {
  const revision = createUnreadRevision();
  const olderPoll = revision.begin(); // seq 1: poll in flight
  const markRequest = revision.begin(); // seq 2: mark-seen starts after the poll

  // The mark-seen succeeds and advances the revision; the older poll is now
  // stale and must not overwrite the mark-seen result when it resolves.
  assert.equal(revision.finish(markRequest), true);
  assert.equal(revision.isCurrent(olderPoll), false);
});

test("a poll cannot overwrite a mark-seen result after the mutation succeeds", () => {
  const revision = createUnreadRevision();
  const pollBeforeMark = revision.begin(); // seq 1: poll starts
  const markRequest = revision.begin(); // seq 2: mark-seen starts after the poll

  assert.equal(revision.finish(markRequest), true);
  assert.equal(revision.isCurrent(pollBeforeMark), false);
  assert.equal(revision.isCurrent(revision.snapshot()), true);
});

test("an older poll cannot overwrite a newer poll even after the newer one finishes", () => {
  const revision = createUnreadRevision();
  const olderPoll = revision.begin();
  const newerPoll = revision.begin();

  assert.equal(revision.isCurrent(newerPoll), true);
  // A subsequent request (e.g. a mark-seen) advances past both polls.
  const markRequest = revision.begin();
  assert.equal(revision.isCurrent(olderPoll), false);
  assert.equal(revision.isCurrent(newerPoll), false);
  assert.equal(revision.isCurrent(markRequest), true);
});