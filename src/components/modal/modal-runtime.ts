// DOM-side modal runtime helpers shared by the shared Modal and the lightweight
// DialogFrame (student photo/camera/submission/before-sign dialogs).
// Pure logic lives in ./modal-logic so it stays unit-testable without a DOM.

export const FOCUSABLE_SELECTOR = [
  "a[href]",
  "button:not([disabled])",
  "textarea:not([disabled])",
  "input:not([disabled])",
  "select:not([disabled])",
  '[tabindex]:not([tabindex="-1"])',
].join(",");

export function getFocusableElements(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    (el) => el.offsetWidth > 0 || el.offsetHeight > 0 || el.getClientRects().length > 0,
  );
}

export function prefersReducedMotion(): boolean {
  if (typeof document === "undefined") return false;
  if (document.documentElement.getAttribute("data-motion") === "reduce") return true;
  return typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
}

interface ScrollLockToken {
  id: symbol;
  scrollY: number;
  originalStyles: {
    position: string;
    top: string;
    width: string;
    overflow: string;
    paddingRight: string;
  };
}

const activeScrollLocks = new Set<symbol>();
let scrollLockState: { scrollY: number; originalStyles: ScrollLockToken["originalStyles"] } | null = null;

/** Reference-counted body scroll lock; nested locks restore correctly on release. */
export function acquireScrollLock(): symbol {
  const token = Symbol("scroll-lock");
  if (activeScrollLocks.size === 0) {
    const scrollY = window.scrollY;
    const originalStyles = {
      position: document.body.style.position,
      top: document.body.style.top,
      width: document.body.style.width,
      overflow: document.body.style.overflow,
      paddingRight: document.body.style.paddingRight,
    };
    const scrollbarWidth = window.innerWidth - document.documentElement.clientWidth;
    document.body.style.position = "fixed";
    document.body.style.top = `-${scrollY}px`;
    document.body.style.width = "100%";
    document.body.style.overflow = "hidden";
    if (scrollbarWidth > 0) {
      document.body.style.paddingRight = `${scrollbarWidth}px`;
    }
    scrollLockState = { scrollY, originalStyles };
  }
  activeScrollLocks.add(token);
  return token;
}

export function releaseScrollLock(token: symbol) {
  if (!activeScrollLocks.has(token)) return;
  activeScrollLocks.delete(token);
  if (activeScrollLocks.size === 0 && scrollLockState) {
    document.body.style.position = scrollLockState.originalStyles.position;
    document.body.style.top = scrollLockState.originalStyles.top;
    document.body.style.width = scrollLockState.originalStyles.width;
    document.body.style.overflow = scrollLockState.originalStyles.overflow;
    document.body.style.paddingRight = scrollLockState.originalStyles.paddingRight;
    window.scrollTo(0, scrollLockState.scrollY);
    scrollLockState = null;
  }
}

// ============================================================================
// Shared modal stack management for Modal and DialogFrame
// ============================================================================

export interface OverlayStackEntry {
  id: number;
  closeOnEscape: boolean;
  preventCloseWhileBusy: boolean;
  handleClose: () => void;
  panelRef: React.RefObject<HTMLElement | null>;
  isDialogFrame: boolean;
}

const overlayStack: OverlayStackEntry[] = [];
let overlayIdCounter = 0;

export function registerOverlay(entry: Omit<OverlayStackEntry, "id">): number {
  const id = ++overlayIdCounter;
  overlayStack.push({ ...entry, id });
  return id;
}

export function unregisterOverlay(id: number): void {
  const idx = overlayStack.findIndex((e) => e.id === id);
  if (idx !== -1) {
    overlayStack.splice(idx, 1);
  }
}

export function getTopmostOverlay(): OverlayStackEntry | null {
  return overlayStack.length > 0 ? overlayStack[overlayStack.length - 1] : null;
}

export function isTopmostOverlay(id: number): boolean {
  return overlayStack.length > 0 && overlayStack[overlayStack.length - 1].id === id;
}

/**
 * Shared focus trap handler for Tab key.
 * Call this from keydown handlers when the overlay is interactive and topmost.
 */
export function handleTabTrap(panelRef: React.RefObject<HTMLElement | null>, event: KeyboardEvent): boolean {
  if (event.key !== "Tab" || !panelRef.current) return false;
  const focusable = getFocusableElements(panelRef.current);
  if (focusable.length === 0) return false;
  const activeIndex = focusable.indexOf(document.activeElement as HTMLElement);
  const decision = resolveTabWrap({ activeIndex, count: focusable.length, shiftKey: event.shiftKey });
  if (decision.wrap) {
    event.preventDefault();
    focusable[decision.targetIndex].focus();
    return true;
  }
  return false;
}

/**
 * Shared focusin handler to contain focus within the topmost overlay.
 * Call this from a focusin event listener (with capture: true) when the overlay is interactive and topmost.
 */
export function handleFocusContainment(
  panelRef: React.RefObject<HTMLElement | null>,
  event: FocusEvent
): boolean {
  const target = event.target as HTMLElement;
  if (panelRef.current && !panelRef.current.contains(target)) {
    event.preventDefault();
    const focusable = getFocusableElements(panelRef.current);
    if (focusable.length > 0) {
      focusable[0].focus();
    } else {
      panelRef.current.focus();
    }
    return true;
  }
  return false;
}

/**
 * Resolve Tab wrap decision - re-exported from modal-logic for shared use.
 */
import { resolveTabWrap, type TabWrapDecision } from "./modal-logic";

export { resolveTabWrap };
export type { TabWrapDecision } from "./modal-logic";