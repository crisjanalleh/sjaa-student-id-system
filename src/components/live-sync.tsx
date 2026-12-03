"use client";

import { AlertCircle, Check, Loader2, RefreshCw } from "lucide-react";
import { createContext, useContext, useState, type ReactNode } from "react";
import type { UnreadCounts, UnreadSection } from "@/lib/unread";

export type LiveSync = {
  unread: UnreadCounts;
  /**
   * Mark a section read on the server. The unread counts are updated only after
   * the server confirms success; on failure the counts are retained and the
   * error is thrown so the caller can surface it.
   */
  markSectionSeen: (section: UnreadSection) => Promise<void>;
  /** Reload server-rendered page data only. Never advances a seen marker. */
  refreshData: () => void;
};

export const LiveSyncContext = createContext<LiveSync | null>(null);

type Tone = "active" | "new" | "idle";

// Green = active/healthy, amber = something new needs a look, grey = nothing on record.
const DOT: Record<Tone, string> = {
  active: "bg-[var(--indicator-active)]",
  new: "bg-[var(--new-bg)]",
  idle: "bg-[var(--line-strong)]",
};

const PILL =
  "inline-flex shrink-0 items-center gap-2 rounded-full border border-[var(--line)] bg-[var(--elevated)] px-3.5 py-1.5 text-xs font-semibold text-[var(--ink)] shadow-xs";

/** Card-style pill with a coloured status dot. */
export function StatusPill({ tone = "active", pulse = false, children }: { tone?: Tone; pulse?: boolean; children: ReactNode }) {
  return (
    <div className={PILL}>
      <span className="relative flex h-2 w-2" aria-hidden>
        {pulse && <span className={`absolute inline-flex h-full w-full animate-ping rounded-full opacity-70 ${DOT[tone]}`} />}
        <span className={`relative inline-flex h-2 w-2 rounded-full ${DOT[tone]}`} />
      </span>
      {children}
    </div>
  );
}

/**
 * Header count pill: total records plus a live "new" pill that clears once the
 * new records are viewed. The pill is a mark-seen action: it shows a pending
 * state while the request is in flight, and an accessible error with a retry
 * affordance if the server rejects the request. The unread count is only
 * cleared after the server confirms success.
 */
export default function CountIndicator({
  section,
  total,
  singular,
  plural,
}: {
  section: UnreadSection;
  total: number;
  singular: string;
  plural?: string;
}) {
  const live = useContext(LiveSyncContext);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const fresh = live?.unread[section] ?? 0;
  const label = total === 1 ? singular : plural ?? `${singular}s`;

  async function markRead() {
    if (!live || pending) return;
    setPending(true);
    setError("");
    try {
      await live.markSectionSeen(section);
      // Data reload happens only after a confirmed successful mark-seen.
      live.refreshData();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not mark this section as read. Please try again.");
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      <StatusPill tone={total > 0 ? "active" : "idle"}>
        <span className="tabular-nums">{total.toLocaleString()}</span> {label}
      </StatusPill>
      {fresh > 0 && live && (
        <button
          type="button"
          className="new-chip"
          onClick={() => void markRead()}
          disabled={pending}
          aria-busy={pending}
          title={pending ? "Marking as read…" : "Show the new records"}
        >
          {pending ? (
            <Loader2 className="h-3 w-3 animate-spin" aria-hidden />
          ) : (
            <span className="relative flex h-2 w-2" aria-hidden>
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[var(--new-bg)] opacity-70" />
              <span className="relative inline-flex h-2 w-2 rounded-full bg-[var(--new-bg)]" />
            </span>
          )}
          <span className="tabular-nums">{fresh > 999 ? "999+" : fresh}</span> new
          <RefreshCw className="h-3 w-3 opacity-70" aria-hidden />
          {pending ? "Marking…" : error ? "Retry" : "Refresh"}
        </button>
      )}
      {error && (
        <span className="inline-flex items-center gap-1 text-xs font-semibold" style={{ color: "var(--danger)" }} role="alert">
          <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden />
          {error}
        </span>
      )}
      {!error && fresh === 0 && live && pending && (
        <span className="inline-flex items-center gap-1 text-xs font-semibold" style={{ color: "var(--success)" }} role="status">
          <Check className="h-3.5 w-3.5" aria-hidden /> Up to date
        </span>
      )}
    </div>
  );
}