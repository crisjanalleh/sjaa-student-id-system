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