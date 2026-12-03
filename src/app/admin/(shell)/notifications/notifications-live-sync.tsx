"use client";

import { useCallback, useContext, useEffect, useRef } from "react";
import { LiveSyncContext } from "@/components/live-sync";
import { readJsonResponseStrict } from "@/lib/client-response";

const NORMAL_POLL_MS = 5_000;
const PENDING_POLL_MS = 3_000;

/**
 * Keeps the Notification Log page's data in sync with new and updated
 * notification records without requiring a manual browser refresh.
 *
 * This is a DATA-ONLY refresh: it reloads server-rendered rows when the sync
 * key changes (a new row, a pending -> sent/failed transition, a retry, or an
 * acknowledgement). It must never advance the Notifications seen marker — that
 * happens only when the admin explicitly activates the page's Refresh chip or
 * navigates into the section.
 */
export default function NotificationsLiveSync({
  syncKey,
  hasPending,
}: {
  syncKey: string;
  hasPending: boolean;
}) {
  const live = useContext(LiveSyncContext);
  const syncKeyRef = useRef(syncKey);
  const refreshTimerRef = useRef(0);
  const pendingKeyRef = useRef<string | null>(null);

  useEffect(() => {
    syncKeyRef.current = syncKey;
  }, [syncKey]);

  // Honest, bounded coalescing. router.refresh() is fire-and-forget (returns
  // void), so we cannot hold a real in-flight promise. Instead, repeated change
  // detections within a short trailing window are folded into a single refresh:
  // the first schedules a refresh on the next tick; further detections update
  // the remembered key but do not schedule another. This prevents a burst of
  // transitions from causing a storm of RSC refreshes while still converging.
  const refreshData = useCallback(
    (nextKey: string) => {
      pendingKeyRef.current = nextKey;
      if (refreshTimerRef.current) return;
      refreshTimerRef.current = window.setTimeout(() => {
        refreshTimerRef.current = 0;
        syncKeyRef.current = pendingKeyRef.current ?? syncKeyRef.current;
        pendingKeyRef.current = null;
        if (live) live.refreshData();
        else window.location.reload();
      }, 0);
    },
    [live],
  );

  useEffect(() => {
    return () => window.clearTimeout(refreshTimerRef.current);
  }, []);

  // Poll the notification sync key. One interval owner, single-flight, with
  // backoff on errors; idles while hidden and refreshes once on visibility.
  useEffect(() => {
    let stopped = false;
    let timer = 0;
    let failures = 0;
    let controller: AbortController | null = null;
    const baseInterval = hasPending ? PENDING_POLL_MS : NORMAL_POLL_MS;

    async function check() {
      if (stopped || controller) return;
      if (document.visibilityState !== "visible") return;
      controller = new AbortController();
      const requestController = controller;
      try {
        const response = await fetch("/api/admin/notifications/sync", {
          cache: "no-store",
          headers: { "x-sjaa-passive": "1" },
          signal: requestController.signal,
        });
        if (response.status === 401) {
          stopped = true;
          window.location.assign("/admin/login");
          return;
        }
        const data = await readJsonResponseStrict<{ ok?: boolean; key?: string }>(
          response,
          "The notification sync request returned an invalid response",
        );
        if (data.ok && typeof data.key === "string" && !stopped) {
          failures = 0;
          if (data.key !== syncKeyRef.current) {
            refreshData(data.key);
          }
        } else if (!stopped) {
          failures++;
        }
      } catch {
        if (!stopped) failures++;
      } finally {
        if (controller === requestController) controller = null;
      }
    }

    function schedule() {
      if (stopped) return;
      const delay = Math.min(30_000, baseInterval * 2 ** Math.min(failures, 3));
      timer = window.setTimeout(() => {
        void check().finally(schedule);
      }, delay);
    }

    const onVisible = () => {
      if (document.visibilityState !== "visible" || stopped) return;
      window.clearTimeout(timer);
      if (controller) return; // a check is already in flight; it will reschedule
      void check().finally(schedule);
    };

    schedule();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
      controller?.abort();
    };
  }, [hasPending, refreshData]);

  return null;
}