import assert from "node:assert/strict";
import test from "node:test";
import {
  acknowledgeCurrentRevision,
  areSelectedStudentsReviewed,
  isStudentReviewed,
  updatePreviewRevision,
} from "../src/lib/print-review-state";

test("loading a preview revision alone does not mark a student reviewed", () => {
  const previews = new Map([[1, "rev-A"]]);
  const reviews = new Map<number, string>();
  assert.equal(isStudentReviewed(previews, reviews, 1), false);
});

test("explicit acknowledgement is tied to the current loaded revision", () => {
  const previews = new Map([[1, "rev-A"]]);
  const reviews = acknowledgeCurrentRevision(previews, new Map(), 1);
  assert.equal(isStudentReviewed(previews, reviews, 1), true);
  assert.equal(acknowledgeCurrentRevision(new Map(), reviews, 2), reviews);
});

test("new or missing preview revisions invalidate a previous acknowledgement", () => {
  const oldPreviews = new Map([[1, "rev-A"]]);
  const oldReviews = new Map([[1, "rev-A"]]);
  const changed = updatePreviewRevision(oldPreviews, oldReviews, 1, "rev-B");
  assert.equal(isStudentReviewed(changed.previewRevisions, changed.reviewedRevisions, 1), false);
  const cleared = updatePreviewRevision(changed.previewRevisions, oldReviews, 1, null);
  assert.equal(isStudentReviewed(cleared.previewRevisions, cleared.reviewedRevisions, 1), false);
});

test("profile changes invalidate only the changed student's revision and review", () => {
  const previews = new Map([[1, "rev-A"], [2, "rev-B"]]);
  const reviews = new Map([[1, "rev-A"], [2, "rev-B"]]);
  // The profile-change handler clears this student's revision before refreshing.
  const changed = updatePreviewRevision(previews, reviews, 1, null);
  assert.equal(isStudentReviewed(changed.previewRevisions, changed.reviewedRevisions, 1), false);
  assert.equal(isStudentReviewed(changed.previewRevisions, changed.reviewedRevisions, 2), true);
});

test("batch readiness fails when any selected student lacks explicit review", () => {
  const previews = new Map([[1, "rev-A"], [2, "rev-B"]]);
  const reviews = acknowledgeCurrentRevision(previews, new Map(), 1);
  assert.equal(areSelectedStudentsReviewed([1, 2], previews, reviews), false);
  assert.equal(areSelectedStudentsReviewed([1], previews, reviews), true);
});
