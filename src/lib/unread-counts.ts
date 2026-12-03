// Kept in sync with UNREAD_SECTIONS in @/lib/unread. Duplicated here so this
// pure, client-safe module does not pull the server-only database layer into
// client bundles or unit tests.
export const UNREAD_COUNT_SECTIONS = ["applications", "print", "qr", "notifications", "audit"] as const;
export type UnreadCountSection = (typeof UNREAD_COUNT_SECTIONS)[number];
export type UnreadCountMap = Record<UnreadCountSection, number>;

/** A response body from /api/admin/unread that has not yet been validated. */
export type UnreadResponseBody = {
  ok?: unknown;
  counts?: unknown;
  error?: unknown;
};

export type UnreadParseResult =
  | { ok: true; counts: UnreadCountMap }
  | { ok: false; error: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Validate an unread-count payload. A payload is authoritative only when it is
 * a complete object with a finite, non-negative integer for every section.
 * Missing, malformed, or partial counts are rejected rather than treated as a
 * successful (zeroed) result.
 */
export function parseUnreadCountsPayload(payload: unknown): UnreadParseResult {
  if (!isRecord(payload)) {
    return { ok: false, error: "The unread-count response was malformed." };
  }
  const counts = payload.counts;
  if (!isRecord(counts)) {
    return { ok: false, error: "The unread-count response was missing counts." };
  }
  const parsed = {} as UnreadCountMap;
  for (const section of UNREAD_COUNT_SECTIONS) {
    const value = counts[section];
    if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
      return { ok: false, error: `The unread-count response had an invalid "${section}" count.` };
    }
    parsed[section] = value;
  }
  return { ok: true, counts: parsed };
}

/**
 * Validate a mark-seen response. Success requires an explicit `ok === true`
 * plus a complete, valid unread-count payload. A non-2xx response, `ok: false`,
 * or malformed counts are all failures.
 */
export function parseMarkSeenResponse(
  responseOk: boolean,
  payload: unknown,
): UnreadParseResult {
  if (!responseOk) {
    const message =
      isRecord(payload) && typeof payload.error === "string" && payload.error.trim()
        ? payload.error
        : "The mark-seen request failed.";
    return { ok: false, error: message };
  }
  if (!isRecord(payload) || payload.ok !== true) {
    const message =
      isRecord(payload) && typeof payload.error === "string" && payload.error.trim()
        ? payload.error
        : "The server did not confirm the section was marked read.";
    return { ok: false, error: message };
  }
  return parseUnreadCountsPayload(payload);
}

/** Section counts changed between two snapshots (drives the page-level "new" chip). */
export function changedUnreadSections(previous: UnreadCountMap, next: UnreadCountMap): UnreadCountMap {
  const changed = {} as UnreadCountMap;
  for (const section of UNREAD_COUNT_SECTIONS) {
    changed[section] = next[section] !== previous[section] ? next[section] : 0;
  }
  return changed;
}

/** True when every section count is identical between two snapshots. */
export function unreadCountsEqual(a: UnreadCountMap, b: UnreadCountMap): boolean {
  return UNREAD_COUNT_SECTIONS.every((section) => a[section] === b[section]);
}