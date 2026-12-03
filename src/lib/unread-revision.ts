/**
 * Monotonic request-ordering core shared by the admin unread-count client.
 *
 * Every unread request (passive poll or mark-seen mutation) takes a unique,
 * strictly increasing sequence number when it starts. Only the response whose
 * sequence is still the newest may update the UI, so an older response that
 * resolves late can never overwrite newer state — and a mark-seen mutation
 * invalidates every poll that was already in flight when it began.
 */
export function createUnreadRevision() {
  let revision = 0;
  return {
    /** Claim the newest sequence for a request that is starting now. */
    begin: () => ++revision,
    /** The newest claimed sequence; a response is applicable only while it equals this. */
    snapshot: () => revision,
    isCurrent: (candidate: number) => candidate === revision,
    /**
     * Finish a mark-seen mutation. Advances the revision only when the mutation
     * is still the newest request, so an older mutation can never clobber a
     * newer one. Returns whether this mutation is the authoritative result.
     */
    finish: (candidate: number) => {
      if (candidate !== revision) return false;
      revision++;
      return true;
    },
  };
}

export type UnreadRevision = ReturnType<typeof createUnreadRevision>;