"use client";

import {
  Bell,
  IdCard,
  Inbox,
  LayoutDashboard,
  LogOut,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  Printer,
  QrCode,
  ScrollText,
  ShieldCheck,
  SlidersHorizontal,
  UserRound,
  X,
  MapPin,
  ChevronDown,
  ChevronRight,
  Loader2,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { LiveSyncContext } from "@/components/live-sync";
import { SCHOOL } from "@/lib/config";
import DisplayPreferences from "@/components/display-preferences";
import SjaaLogo from "@/components/sjaa-logo";
import ManilaClock from "@/components/manila-clock";
import PrintProgressDock from "@/components/print-progress/print-progress-dock";
import { Modal } from "@/components/modal";
import { readJsonResponseStrict } from "@/lib/client-response";
import { createCrossTabPort, createUnreadCoordinator } from "@/lib/unread-revision";
import { parseMarkSeenResponse, parseUnreadCountsPayload, unreadCountsEqual, type UnreadResponseBody } from "@/lib/unread-counts";
import type { UnreadCounts, UnreadSection } from "@/lib/unread";
import { applySavedTheme } from "@/lib/preferences";

const NAV: { href: string; label: string; icon: LucideIcon; exact: boolean; unread?: UnreadSection }[] = [
  { href: "/admin", label: "Dashboard", icon: LayoutDashboard, exact: true },
  { href: "/admin/applications", label: "Applications", icon: Inbox, exact: false, unread: "applications" },
  { href: "/admin/validation", label: "Semester Validation", icon: ShieldCheck, exact: false },
  { href: "/admin/print", label: "Batch Print", icon: Printer, exact: false, unread: "print" },
  { href: "/admin/template", label: "ID Template", icon: IdCard, exact: false },
  { href: "/admin/qr", label: "QR Codes", icon: QrCode, exact: false, unread: "qr" },
  { href: "/admin/notifications", label: "Notifications", icon: Bell, exact: false, unread: "notifications" },
  { href: "/admin/audit", label: "Audit Trail", icon: ScrollText, exact: false, unread: "audit" },
];

const UNREAD_KEYS = ["applications", "print", "qr", "notifications", "audit"] as const;
const UNREAD_POLL_MS = 5_000;
const COLLAPSE_KEY = "sjaa-sidebar-collapsed";
const collapseListeners = new Set<() => void>();

function subscribeCollapsed(listener: () => void) {
  collapseListeners.add(listener);
  window.addEventListener("storage", listener);
  return () => {
    collapseListeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
}

function getCollapsed() {
  try {
    return localStorage.getItem(COLLAPSE_KEY) === "1";
  } catch {
    return false;
  }
}

function setCollapsedPref(value: boolean) {
  try {
    localStorage.setItem(COLLAPSE_KEY, value ? "1" : "0");
  } catch {
    /* storage unavailable: preference is not saved */
  }
  collapseListeners.forEach((listener) => listener());
}

function badgeText(count: number) {
  return count > 99 ? "99+" : String(count);
}

export default function AdminShell({
  fullName,
  username,
  avatarDataUrl,
  csrfToken,
  initialUnread,
  children,
}: {
  fullName: string;
  username: string;
  avatarDataUrl: string | null;
  csrfToken: string;
  initialUnread: UnreadCounts;
  children: ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const [loggingOut, setLoggingOut] = useState(false);
  const [logoutError, setLogoutError] = useState("");
  const [signOutOpen, setSignOutOpen] = useState(false);
  const collapsed = useSyncExternalStore(subscribeCollapsed, getCollapsed, () => false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [workspaceOpen, setWorkspaceOpen] = useState(false);
  const [unread, setUnread] = useState<UnreadCounts>(initialUnread);
  const unreadRef = useRef(unread);
  const [coordinator] = useState(createUnreadCoordinator);
  const [crossTab] = useState(createCrossTabPort);
  const refreshingRef = useRef(false);
  const refreshTimerRef = useRef(0);
  const activeSection = NAV.find((item) => item.unread && pathname.startsWith(item.href))?.unread ?? null;

  const applyUnread = useCallback((next: UnreadCounts) => {
    if (unreadCountsEqual(unreadRef.current, next)) return;
    unreadRef.current = next;
    setUnread(next);
  }, []);

  useEffect(() => {
    applySavedTheme();
  }, []);

  // Another tab of the same admin marked a section read: invalidate any poll
  // that was in flight here so it cannot restore a stale count.
  useEffect(() => {
    const unsubscribe = crossTab.subscribe(() => coordinator.noteCrossTabMutation());
    return () => {
      unsubscribe();
      crossTab.close();
    };
  }, [coordinator, crossTab]);

  function toggleCollapsed() {
    setCollapsedPref(!collapsed);
  }

  function openWorkspace() {
    if (collapsed) {
      setCollapsedPref(false);
      setWorkspaceOpen(true);
      return;
    }
    setWorkspaceOpen((open) => !open);
  }

  useEffect(() => {
    if (!drawerOpen) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setDrawerOpen(false);
    };
    document.addEventListener("keydown", closeOnEscape);
    return () => document.removeEventListener("keydown", closeOnEscape);
  }, [drawerOpen]);

  // Data-only reload: re-renders server components but never advances a seen
  // marker. Coalesces bursts: while a refresh is already requested, further
  // calls are folded into one trailing refresh scheduled on the next tick, so a
  // single unchanged state does not cause a storm of refreshes.
  const refreshData = useCallback(() => {
    if (refreshingRef.current) return;
    refreshingRef.current = true;
    window.clearTimeout(refreshTimerRef.current);
    refreshTimerRef.current = window.setTimeout(() => {
      refreshingRef.current = false;
      router.refresh();
    }, 0);
  }, [router]);

  // The single mark-seen path. A mutation invalidates any in-flight poll and
  // blocks new polls until it settles. The unread counts are replaced only
  // after the server confirms success with a complete, valid payload; any
  // failure throws so callers can surface it and the counts are retained.
  const markSectionSeen = useCallback(
    async (section: UnreadSection) => {
      const seq = coordinator.beginMutation();
      try {
        const response = await fetch("/api/admin/unread", {
          method: "POST",
          headers: { "content-type": "application/json", "x-csrf-token": csrfToken },
          body: JSON.stringify({ section }),
        });
        const body = await readJsonResponseStrict<UnreadResponseBody>(
          response,
          "The unread-count request returned an invalid response",
        );
        const result = parseMarkSeenResponse(response.ok, body);
        if (!result.ok) throw new Error(result.error);
        const outcome = coordinator.finishMutation(seq);
        if (outcome.apply) {
          applyUnread(result.counts);
          // Announce to other tabs of this admin (section name only).
          crossTab.post(section);
        }
      } catch (error) {
        // Ensure the coordinator resumes polling even on failure.
        coordinator.finishMutation(seq);
        throw error;
      }
    },
    [applyUnread, coordinator, crossTab, csrfToken],
  );

  // Entering a section marks it read (its list was just rendered). Arrivals after
  // that raise the badge and the page's "new" chip until the admin views them or
  // reopens the section. A failed auto-mark is intentionally silent: the badge
  // simply stays until the next visit or an explicit Refresh.
  useEffect(() => {
    if (!activeSection) return;
    const section = activeSection;
    void (async () => {
      try {
        await markSectionSeen(section);
      } catch {
        /* offline or rejected: the badge stays until the next visit */
      }
    })();
  }, [activeSection, markSectionSeen]);

  // Single-flight unread polling. The coordinator guarantees only the newest
  // valid poll applies and that no poll starts or applies while a mark-seen
  // mutation is pending. Idles while the tab is hidden, refreshes once on
  // visibility, backs off on errors, and aborts in-flight work on unmount.
  useEffect(() => {
    let stopped = false;
    let timer = 0;
    let failures = 0;
    let controller: AbortController | null = null;

    async function tick() {
      if (stopped || controller) return;
      if (document.visibilityState !== "visible") return;
      const generation = coordinator.currentGeneration();
      const poll = coordinator.beginPoll();
      if (!poll) return; // a mutation is pending; it will resume polling
      controller = new AbortController();
      const requestController = controller;
      coordinator.setPollAbort(() => requestController.abort());
      try {
        const response = await fetch("/api/admin/unread", {
          cache: "no-store",
          headers: { "x-sjaa-passive": "1" },
          signal: requestController.signal,
        });
        if (response.status === 401) {
          stopped = true;
          window.location.assign("/admin/login");
          return;
        }
        const body = await readJsonResponseStrict<UnreadResponseBody>(
          response,
          "The unread-count request returned an invalid response",
        );
        const result = parseUnreadCountsPayload(body);
        if (!result.ok) throw new Error(result.error);
        if (!stopped && coordinator.pollIsCurrent(poll.seq, generation)) {
          failures = 0;
          applyUnread(result.counts);
        }
      } catch {
        if (!stopped) failures++;
      } finally {
        coordinator.setPollAbort(null);
        coordinator.endPoll(poll.seq);
        if (controller === requestController) controller = null;
      }
    }

    function schedule() {
      if (stopped) return;
      const delay = Math.min(30_000, UNREAD_POLL_MS * 2 ** Math.min(failures, 3));
      timer = window.setTimeout(() => {
        void tick().finally(schedule);
      }, delay);
    }

    const onVisible = () => {
      if (document.visibilityState !== "visible" || stopped) return;
      window.clearTimeout(timer);
      if (controller) return; // a request is already in flight; it will reschedule
      void tick().finally(schedule);
    };

    schedule();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
      window.clearTimeout(refreshTimerRef.current);
      document.removeEventListener("visibilitychange", onVisible);
      controller?.abort();
      coordinator.setPollAbort(null);
    };
  }, [applyUnread, coordinator]);

  const liveSync = useMemo(
    () => ({ unread, markSectionSeen, refreshData }),
    [unread, markSectionSeen, refreshData],
  );
  const totalUnread = UNREAD_KEYS.reduce((sum, key) => sum + unread[key], 0);

  async function logout() {
    if (loggingOut) return;
    setLoggingOut(true);
    setLogoutError("");
    try {
      const response = await fetch("/api/admin/logout", {
        method: "POST",
        headers: { "x-csrf-token": csrfToken },
      });
      if (!response.ok) {
        setLogoutError("Could not sign out. Please try again.");
        return;
      }
      setSignOutOpen(false);
      router.replace("/admin/login");
      router.refresh();
    } catch {
      setLogoutError("Connection problem while signing out. Please try again.");
    } finally {
      setLoggingOut(false);
    }
  }

  const avatar = (
    <span className="sb-avatar flex shrink-0 overflow-hidden">
      {avatarDataUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={avatarDataUrl} alt="" className="h-full w-full object-cover" />
      ) : fullName.trim().charAt(0).toUpperCase() || <UserRound className="h-5 w-5" aria-hidden />}
    </span>
  );

  return (
    <div className="admin-app" data-collapsed={collapsed} data-drawer={drawerOpen}>
      <div className="sb-topbar no-print">
        <button type="button" className="sb-icon-btn" onClick={() => setDrawerOpen(true)} aria-label="Open navigation menu">
          <Menu className="h-5 w-5" aria-hidden />
        </button>
        <SjaaLogo className="h-8 w-8 object-contain" />
        <span className="truncate text-sm font-bold">Student ID Administration</span>
        <div className="ml-auto flex shrink-0 items-center gap-2">
          {totalUnread > 0 && (
            <span className="nav-badge" aria-label={`${totalUnread} new`}>
              {badgeText(totalUnread)}
            </span>
          )}
          <Link
            href="/admin/profile"
            className="sb-topbar-avatar"
            aria-label={`Account: ${fullName}`}
            title={`${fullName} — profile`}
          >
            {avatar}
          </Link>
        </div>
      </div>
      <button
        type="button"
        className="sb-backdrop no-print"
        aria-label="Close navigation menu"
        tabIndex={drawerOpen ? 0 : -1}
        onClick={() => setDrawerOpen(false)}
      />
      <aside className="sidebar no-print" aria-label="Administration sidebar">
        <div className="sb-head">
          <SjaaLogo className="sb-logo object-contain" priority />
          <div className="sb-label min-w-0 flex-1">
            <p className="sb-school-name">{SCHOOL.name}</p>
            <p className="sb-school-sub">Student ID Administration</p>
          </div>
          <button
            type="button"
            className="sb-icon-btn sb-collapse-btn"
            onClick={toggleCollapsed}
            aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            aria-expanded={!collapsed}
            title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          >
            {collapsed ? <PanelLeftOpen className="h-5 w-5" aria-hidden /> : <PanelLeftClose className="h-5 w-5" aria-hidden />}
          </button>
          <button type="button" className="sb-icon-btn sb-close-btn" onClick={() => setDrawerOpen(false)} aria-label="Close navigation menu">
            <X className="h-5 w-5" aria-hidden />
          </button>
        </div>

        <div className="sb-scroll">
          <div className="sb-clock">
            <ManilaClock />
          </div>

          <nav className="sb-nav" aria-label="Administration">
            {NAV.map((item) => {
              const active = item.exact ? pathname === item.href : pathname.startsWith(item.href);
              const count = item.unread ? unread[item.unread] : 0;
              const Icon = item.icon;
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  data-active={active}
                  className="sb-link"
                  aria-current={active ? "page" : undefined}
                  title={collapsed ? item.label : undefined}
                  onClick={() => setDrawerOpen(false)}
                >
                  <Icon className="sb-icon" aria-hidden />
                  <span className="sb-label">{item.label}</span>
                  {count > 0 && (
                    <span className="nav-badge sb-badge" aria-label={`${count} new`}>
                      {badgeText(count)}
                    </span>
                  )}
                </Link>
              );
            })}
          </nav>

          <div className="sb-workspace" data-open={workspaceOpen && !collapsed}>
            <button
              type="button"
              className="sb-link sb-workspace-toggle"
              onClick={openWorkspace}
              aria-expanded={workspaceOpen && !collapsed}
              aria-controls="sb-workspace-body"
              title={collapsed ? "Workspace" : undefined}
            >
              <SlidersHorizontal className="sb-icon" aria-hidden />
              <span className="sb-label">Workspace</span>
              <ChevronDown className="sb-chevron sb-label" aria-hidden />
            </button>
            <div className="sb-workspace-body" id="sb-workspace-body" inert={!workspaceOpen || collapsed}>
              <div className="sb-workspace-inner">
                <div className="ws-groups">
                  <DisplayPreferences />
                </div>
              </div>
            </div>
          </div>
        </div>

        <div className="sb-foot">
          <Link
            href="/admin/profile"
            className="sb-profile group"
            data-active={pathname.startsWith("/admin/profile")}
            title={collapsed ? `${fullName} — profile` : undefined}
            onClick={() => setDrawerOpen(false)}
          >
            <div className="relative shrink-0">
              {avatar}
              <span className="sb-online-dot" aria-hidden />
            </div>
            <div className="sb-label sb-profile-info min-w-0 flex-1 text-left">
              <span className="sb-profile-name block truncate">{fullName}</span>
              <span className="sb-profile-meta flex items-center gap-1.5 mt-0.5">
                <span className="sb-profile-user text-muted truncate text-xs">@{username}</span>
                <span className="sb-profile-tag">Admin</span>
              </span>
            </div>
            <ChevronRight className="sb-label sb-profile-arrow h-4 w-4 shrink-0" aria-hidden />
          </Link>
          <button
            type="button"
            className="btn-signout sb-signout group"
            onClick={() => {
              setLogoutError("");
              setSignOutOpen(true);
            }}
            disabled={loggingOut}
            title={collapsed ? "Sign out" : undefined}
            aria-label="Sign out"
          >
            {loggingOut ? (
              <Loader2 className="h-4 w-4 shrink-0 animate-spin" aria-hidden />
            ) : (
              <LogOut className="h-4 w-4 shrink-0 transition-transform group-hover:translate-x-0.5" aria-hidden />
            )}
            <span className="sb-label">{loggingOut ? "Signing out…" : "Sign out"}</span>
          </button>
          {logoutError && !signOutOpen && (
            <p className="mt-2 text-xs" style={{ color: "var(--danger)" }} role="alert">
              {logoutError}
            </p>
          )}
        </div>
      </aside>

      <div className="admin-content">
        <main className="admin-main mx-auto w-full max-w-7xl px-4 sm:px-6"><LiveSyncContext.Provider value={liveSync}>{children}</LiveSyncContext.Provider></main>
        <footer className="admin-footer no-print">
          <div className="admin-footer-inner">
            <span className="admin-footer-item font-semibold text-[var(--ink)]">Authorized Staff Only</span>
            <span className="admin-footer-sep" aria-hidden>|</span>
            <span className="admin-footer-item admin-footer-address">{SCHOOL.address}</span>
            <span className="admin-footer-sep" aria-hidden>|</span>
            <span className="admin-footer-item font-semibold text-[var(--ink)]" suppressHydrationWarning>
              {new Intl.DateTimeFormat("en-PH", { timeZone: "Asia/Manila", year: "numeric" }).format(new Date())}
            </span>
          </div>
        </footer>
      </div>
      <PrintProgressDock />

      <Modal
        isOpen={signOutOpen}
        onClose={() => {
          if (!loggingOut) setSignOutOpen(false);
        }}
        title="Sign out of SJAA Admin?"
        titleId="signout-title"
        size="sm"
        preventCloseWhileBusy={loggingOut}
        aria-describedby={logoutError ? "signout-error" : undefined}
      >
        <div className="flex flex-col items-center px-6 pb-5 pt-7 text-center">
          <span
            className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl border"
            style={{
              background: "color-mix(in srgb, var(--danger) 12%, transparent)",
              borderColor: "color-mix(in srgb, var(--danger) 28%, transparent)",
              color: "var(--danger)",
            }}
            aria-hidden
          >
            <LogOut className="h-6 w-6" />
          </span>
          <p className="text-muted mt-2 max-w-xs text-xs leading-relaxed">
            You will be returned to the sign-in page and will need your credentials to continue.
          </p>
          {logoutError && (
            <p id="signout-error" className="mt-3 text-xs font-semibold" style={{ color: "var(--danger)" }} role="alert">
              {logoutError}
            </p>
          )}
        </div>
        <div className="grid grid-cols-2 gap-2.5 border-t border-[var(--line)] bg-[var(--card)]/60 px-5 py-4">
          <button
            type="button"
            className="btn btn-outline justify-center"
            onClick={() => setSignOutOpen(false)}
            disabled={loggingOut}
          >
            Stay signed in
          </button>
          <button type="button" className="btn btn-danger justify-center" onClick={logout} disabled={loggingOut}>
            {loggingOut ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <LogOut className="h-4 w-4" aria-hidden />}
            Sign out
          </button>
        </div>
      </Modal>
    </div>
  );
}