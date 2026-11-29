import assert from "node:assert/strict";
import test from "node:test";
import { parsePreviewRevisions } from "../src/lib/preview-revision";

function revisionsMap(entries: [number, string][]): Record<string, unknown> {
  const raw: Record<string, unknown> = {};
  for (const [id, revision] of entries) {
    raw[String(id)] = revision;
  }
  return raw;
}

/* ========================================================================
   Batch-request preview-revision parsing (pure, shared by the POST handler)
   ======================================================================== */

test("parsePreviewRevisions: valid map returns all revisions", () => {
  const result = parsePreviewRevisions([1, 2], revisionsMap([[1, "rev-a"], [2, "rev-b"]]));
  assert.equal(result.ok, true);
  if (!result.ok) throw new Error("expected ok");
  assert.deepEqual([...result.revisions.entries()], [
    [1, "rev-a"],
    [2, "rev-b"],
  ]);
});

test("parsePreviewRevisions: missing previewRevisions (undefined) -> error", () => {
  const result = parsePreviewRevisions([1], undefined);
  assert.equal(result.ok, false);
  if (result.ok) throw new Error("expected error");
  assert.equal(result.error, "Preview revisions are required for every selected student.");
});

test("parsePreviewRevisions: missing previewRevisions (null) -> error", () => {
  const result = parsePreviewRevisions([1], null);
  assert.equal(result.ok, false);
  if (result.ok) throw new Error("expected error");
});

test("parsePreviewRevisions: non-object previewRevisions (array) -> error", () => {
  const result = parsePreviewRevisions([1], [["1", "rev-a"]]);
  assert.equal(result.ok, false);
  if (result.ok) throw new Error("expected error");
});

test("parsePreviewRevisions: non-object previewRevisions (string) -> error", () => {
  const result = parsePreviewRevisions([1], "rev-a");
  assert.equal(result.ok, false);
  if (result.ok) throw new Error("expected error");
});

test("parsePreviewRevisions: missing revision for a selected id -> error", () => {
  const result = parsePreviewRevisions([1, 2], revisionsMap([[1, "rev-a"]]));
  assert.equal(result.ok, false);
  if (result.ok) throw new Error("expected error");
  assert.equal(
    result.error,
    "Missing preview revision for one or more students. Refresh the preview and try again.",
  );
});

test("parsePreviewRevisions: empty-string revision -> error", () => {
  const result = parsePreviewRevisions([1], revisionsMap([[1, ""]]));
  assert.equal(result.ok, false);
  if (result.ok) throw new Error("expected error");
});

test("parsePreviewRevisions: non-string revision (number) -> error", () => {
  const result = parsePreviewRevisions([1], revisionsMap([[1, 123 as unknown as string]]));
  assert.equal(result.ok, false);
  if (result.ok) throw new Error("expected error");
});
