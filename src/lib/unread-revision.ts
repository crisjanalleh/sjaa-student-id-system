/**
 * Unread request coordinator.
 *
 * A small, explicit state machine that governs how passive unread polls and
 * explicit mark-seen mutations update client state. It is framework-agnostic
 * and fully unit-testable with deferred promises.
 *
 * Invariants enforced here:
 *  - Only one passive poll may be in flight at a time (single-flight).
 *  - A passive poll that started before a mark-seen mutation can never become
 *    authoritative after that mutation begins: starting a mutation invalidates
 *    the in-flight poll and blocks new polls until the mutation settles.
 *  - When a mark-seen mutation succeeds, its complete server counts are
 *    authoritative and applied; polling then resumes.
 *  - When a mark-seen mutation fails, previous counts are retained, the error
 *    is surfaced to the explicit caller, and polling resumes.
 *  - Multiple mutations are serialized: a later mutation supersedes an earlier
 *    one, and only the newest confirmed result is applied.
 *  - Aborted/stale requests never mutate state or clear another request's
 *    in-flight marker.
 *
 * Cross-tab note: this coordinator is per mounted AdminShell (one tab). A
 * successful mutation is also announced on a BroadcastChannel so other tabs of
 * the same admin can invalidate their own in-flight polls; see
 * `subscribeCrossTab`. Only non-sensitive section names are broadcast.
 */

export type UnreadCountsLike = Record<string, number>;

export type PollOutcome = {
  /** The request sequence, for diagnostics. */
  seq: number;
  /** True when this poll's result may be applied to state. */
  apply: boolean;
};

export type MutationOutcome = {
  seq: number;
  /** True when this mutation is the authoritative result and may be applied. */
  apply: boolean;
};

export type Coordinator = ReturnType<typeof createUnreadCoordinator>;

export function createUnreadCoordinator() {
  // Monotonic request sequence. Every request (poll or mutation) claims one.
  let seq = 0;
  // The newest sequence that is allowed to apply. A response applies only while
  // its seq === this value.
  let authoritative = 0;
  // A mutation is pending; passive polls must not start or apply.
  let mutationPending = false;
  // A passive poll is currently in flight (single-flight), independent of the
  // abort handle so it stays correct even after the handle is cleared.
  let pollInFlight = false;
  // The sequence of the in-flight poll, so a stale poll settling cannot clear a
  // newer poll's in-flight marker.
  let pollSeq = 0;
  // The in-flight poll's abort handle, so a mutation can cancel it.
  let pollAbort: (() => void) | null = null;
  // Cross-tab invalidation generation. Bumped when another tab marks a section
  // seen; in-flight and future polls capture it and are rejected if it moves.
  let crossTabGeneration = 0;

  function isMutationPending() {
    return mutationPending;
  }

  /**
   * Begin a passive poll. Returns null when a mutation is pending or a poll is
   * already in flight (single-flight). The caller registers the abort handle
   * via `setPollAbort` so a mutation can cancel this poll.
   */
  function beginPoll(): PollOutcome | null {
    if (mutationPending) return null;
    if (pollInFlight) return null; // single-flight: a poll is already running
    pollInFlight = true;
    const mySeq = ++seq;
    pollSeq = mySeq;
    authoritative = mySeq;
    return { seq: mySeq, apply: true };
  }

  /** Register (or clear, with null) the in-flight poll's abort function. */
  function setPollAbort(abort: (() => void) | null) {
    pollAbort = abort;
  }

  /**
   * Clear the in-flight poll marker. Pass the settling poll's seq so a stale
   * poll cannot clear a newer poll's marker; omit to force-clear (cleanup).
   */
  function endPoll(mySeq?: number) {
    if (mySeq !== undefined && mySeq !== pollSeq) return;
    pollInFlight = false;
    pollSeq = 0;
    pollAbort = null;
  }

  /** True when a passive poll with this seq may still apply its result. */
  function pollIsCurrent(mySeq: number, generationAtStart: number): boolean {
    if (mutationPending) return false;
    if (mySeq !== authoritative) return false;
    if (generationAtStart !== crossTabGeneration) return false;
    return true;
  }

  /**
   * Begin a mark-seen mutation. Invalidates any in-flight poll and blocks new
   * polls until the mutation settles. Returns the mutation sequence.
   */
  function beginMutation(): number {
    const mySeq = ++seq;
    authoritative = mySeq;
    mutationPending = true;
    // Abort and clear the in-flight poll; its result is now stale.
    pollInFlight = false;
    pollSeq = 0;
    if (pollAbort) {
      const abort = pollAbort;
      pollAbort = null;
      abort();
    }
    return mySeq;
  }

  /**
   * Finish a mutation. Applies only if this mutation is still the newest
   * authoritative request. Clears the pending flag so polling may resume.
   */
  function finishMutation(mySeq: number): MutationOutcome {
    mutationPending = false;
    if (mySeq !== authoritative) return { seq: mySeq, apply: false };
    authoritative = ++seq;
    return { seq: mySeq, apply: true };
  }

  /** Note that another tab marked a section seen; invalidates in-flight polls. */
  function noteCrossTabMutation() {
    crossTabGeneration++;
    pollInFlight = false;
    pollSeq = 0;
    if (pollAbort) {
      const abort = pollAbort;
      pollAbort = null;
      abort();
    }
  }

  /** The generation a new poll should capture to detect cross-tab changes. */
  function currentGeneration() {
    return crossTabGeneration;
  }

  return {
    beginPoll,
    setPollAbort,
    endPoll,
    pollIsCurrent,
    beginMutation,
    finishMutation,
    noteCrossTabMutation,
    currentGeneration,
    isMutationPending,
  };
}

/**
 * Minimal cross-tab announcement channel. Uses BroadcastChannel when available
 * and falls back to a no-op. Only the section name is sent — never counts,
 * tokens, or student data.
 */
export type CrossTabPort = {
  post: (section: string) => void;
  subscribe: (listener: (section: string) => void) => () => void;
  close: () => void;
};

export function createCrossTabPort(channelName = "sjaa-unread-seen"): CrossTabPort {
  if (typeof BroadcastChannel === "undefined") {
    return { post: () => {}, subscribe: () => () => {}, close: () => {} };
  }
  const channel = new BroadcastChannel(channelName);
  // Do not keep the Node process alive just for the channel (tests, short-lived
  // processes); browsers ignore this.
  (channel as unknown as { unref?: () => void }).unref?.();
  const listeners = new Set<(section: string) => void>();
  // A BroadcastChannel cannot be reopened once closed. Guard post/close so a
  // closed channel never throws (e.g. after a StrictMode unmount/remount cycle
  // leaves a mounted AdminShell with a closed port).
  let closed = false;
  channel.onmessage = (event: MessageEvent) => {
    if (closed) return;
    const section = (event.data as { section?: unknown } | null)?.section;
    if (typeof section === "string") listeners.forEach((listener) => listener(section));
  };
  return {
    post: (section) => {
      if (closed) return;
      channel.postMessage({ section });
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    close: () => {
      if (closed) return;
      closed = true;
      listeners.clear();
      channel.close();
    },
  };
}