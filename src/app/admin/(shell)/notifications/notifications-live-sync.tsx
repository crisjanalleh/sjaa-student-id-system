"use client";

import { useRouter } from "next/navigation";
import { useCallback, useContext, useEffect, useRef } from "react";
import { LiveSyncContext } from "@/components/live-sync";
import { readJsonResponse } from "@/lib/client-response";

const NORMAL_POLL_MS = 5_000;
const PENDING_POLL_MS = 3_000;

/**
 * Keeps the Notification Log page in real-time sync with new and updated
 * notification records without requiring a manual browser refresh.
 */
export default function NotificationsLiveSync({
  syncKey,
  hasPending,
}: {
  syncKey: string;
  hasPending: boolean;
}) {
  const router = useRouter();
  const live = useContext(LiveSyncContext);
  const syncKeyRef = useRef(syncKey);
  const syncingRef = useRef(false);

  useEffect(() => {
    syncKeyRef.current = syncKey;
  }, [syncKey]);

  const refreshNow = useCallback(async () => {
    if (syncingRef.current) return;
    syncingRef.current = true;
    try {
      if (live) {
        await live.viewNew("notifications");
      } else {
        router.refresh();
      }
    } finally {
      syncingRef.current = false;
    }
  }, [live, router]);

  // Immediately pull new notifications when the shared shell unread poll detects them.
  const unreadCount = live?.unread.notifications ?? 0;
  useEffect(() => {
    if (unreadCount > 0) {
      void refreshNow();
    }
  }, [unreadCount, refreshNow]);

  // Also watch for in-place status transitions (pending -> sent/failed) and acknowledgements.
  useEffect(() => {
    let stopped = false;
    let timer = 0;
    let failures = 0;
    const baseInterval = hasPending ? PENDING_POLL_MS : NORMAL_POLL_MS;

    async function check() {
      if (stopped) return;
      if (document.visibilityState === "visible") {
        try {
          const response = await fetch("/api/admin/notifications/sync", {
            cache: "no-store",
            headers: { "x-sjaa-passive": "1" },
          });
          if (response.status === 401) {
            stopped = true;
            window.location.assign("/admin/login");
            return;
          }
          const data = await readJsonResponse<{ ok?: boolean; key?: string }>(
            response,
            "The notification sync request returned an invalid response",
          );
          if (response.ok && data.ok && typeof data.key === "string" && !stopped) {
            failures = 0;
            if (data.key !== syncKeyRef.current) {
              await refreshNow();
            }
          } else {
            failures++;
          }
        } catch {
          failures++;
        }
      }
      if (!stopped) {
        const delay = Math.min(30_000, baseInterval * 2 ** Math.min(failures, 3));
        timer = window.setTimeout(check, delay);
      }
    }

    timer = window.setTimeout(check, baseInterval);
    const onVisible = () => {
      if (document.visibilityState === "visible") {
        window.clearTimeout(timer);
        void check();
      }
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [hasPending, refreshNow]);

  return null;
}
