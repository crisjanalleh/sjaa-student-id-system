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
