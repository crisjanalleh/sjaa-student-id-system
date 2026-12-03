import assert from "node:assert/strict";
import test from "node:test";
import {
  changedUnreadSections,
  parseMarkSeenResponse,
  parseUnreadCountsPayload,
  unreadCountsEqual,
  UNREAD_COUNT_SECTIONS,
  type UnreadCountMap,
} from "../src/lib/unread-counts";

function counts(overrides: Partial<UnreadCountMap> = {}): UnreadCountMap {
  return { applications: 0, print: 0, qr: 0, notifications: 0, audit: 0, ...overrides };
}

test("a complete valid payload parses into counts", () => {
  const result = parseUnreadCountsPayload({ counts: counts({ applications: 3, print: 1 }) });
  assert.equal(result.ok, true);
  if (result.ok) {
    assert.equal(result.counts.applications, 3);
    assert.equal(result.counts.print, 1);
    assert.equal(result.counts.qr, 0);
  }
});

test("missing counts object is a failure", () => {
  const result = parseUnreadCountsPayload({ ok: true });
  assert.equal(result.ok, false);
});

test("a partial counts object (missing a section) is a failure", () => {
  const partial = { applications: 1, print: 2 };
  const result = parseUnreadCountsPayload({ counts: partial });
  assert.equal(result.ok, false);
});

test("non-integer, negative, and non-number counts are failures", () => {
  for (const bad of [-1, 1.5, "3", null, Number.NaN]) {
    const result = parseUnreadCountsPayload({ counts: counts({ qr: bad as never }) });
    assert.equal(result.ok, false, `expected failure for ${String(bad)}`);
  }
});

test("a non-object payload is a failure", () => {
  for (const bad of [null, undefined, 42, "x", []]) {
    assert.equal(parseUnreadCountsPayload(bad).ok, false);
  }
});

test("a successful mark-seen response (ok:true + valid counts) is accepted", () => {
  const result = parseMarkSeenResponse(true, { ok: true, counts: counts({ audit: 2 }) });
  assert.equal(result.ok, true);
  if (result.ok) assert.equal(result.counts.audit, 2);
});

test("a non-2xx mark-seen response is a failure even with valid counts", () => {
  const result = parseMarkSeenResponse(false, { ok: false, error: "Security validation failed.", counts: counts() });
  assert.equal(result.ok, false);
  if (!result.ok) assert.match(result.error, /Security validation failed/);
});

test("ok:false with HTTP 200 is a failure", () => {
  const result = parseMarkSeenResponse(true, { ok: false, error: "Unknown section." });
  assert.equal(result.ok, false);
  if (!result.ok) assert.match(result.error, /Unknown section/);
});

test("a 2xx response missing ok:true is a failure", () => {
  const result = parseMarkSeenResponse(true, { counts: counts() });
  assert.equal(result.ok, false);
});

test("a 2xx response with ok:true but malformed counts is a failure", () => {
  const result = parseMarkSeenResponse(true, { ok: true, counts: { applications: 1 } });
  assert.equal(result.ok, false);
});

test("changedUnreadSections reports only the sections whose counts changed", () => {
  const before = counts({ applications: 2, print: 0, qr: 5 });
  const after = counts({ applications: 2, print: 3, qr: 5, audit: 1 });
  const changed = changedUnreadSections(before, after);
  assert.equal(changed.applications, 0);
  assert.equal(changed.print, 3);
  assert.equal(changed.qr, 0);
  assert.equal(changed.audit, 1);
});

test("unreadCountsEqual is true only when every section matches", () => {
  assert.equal(unreadCountsEqual(counts(), counts()), true);
  assert.equal(unreadCountsEqual(counts({ qr: 1 }), counts()), false);
  for (const section of UNREAD_COUNT_SECTIONS) {
    assert.equal(unreadCountsEqual(counts({ [section]: 1 }), counts()), false, section);
  }
});