"use client";

import { createPortal } from "react-dom";
import { type ReactNode, useEffect, useRef, useCallback, useId, useLayoutEffect } from "react";
import { X } from "lucide-react";

export interface ModalProps {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  titleId?: string;
  children: ReactNode;
  size?: "sm" | "md" | "lg" | "xl" | "full";
  showCloseButton?: boolean;
  closeOnEscape?: boolean;
  closeOnBackdropClick?: boolean;
  preventCloseWhileBusy?: boolean;
  className?: string;
  panelClassName?: string;
  headerContent?: ReactNode;
  footer?: ReactNode;
  "aria-describedby"?: string;
}

const FOCUSABLE_SELECTOR = [
  "a[href]",
  "button:not([disabled])",
  "textarea:not([disabled])",
  "input:not([disabled])",
  "select:not([disabled])",
  "[tabindex]:not([tabindex=\"-1\"])",
].join(",");

function getFocusableElements(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    (el) => el.offsetWidth > 0 || el.offsetHeight > 0 || el.getClientRects().length > 0
  );
}

function trapFocus(container: HTMLElement, event: KeyboardEvent) {
  if (event.key !== "Tab") return;

  const focusable = getFocusableElements(container);
  if (focusable.length === 0) return;

  const first = focusable[0];
  const last = focusable[focusable.length - 1];

  if (event.shiftKey) {
    if (document.activeElement === first) {
      event.preventDefault();
      last.focus();
    }
  } else {
    if (document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }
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

function acquireScrollLock(): symbol {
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

function releaseScrollLock(token: symbol) {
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

const SIZE_CLASSES: Record<string, string> = {
  sm: "max-w-sm",
  md: "max-w-md",
  lg: "max-w-lg",
  xl: "max-w-xl",
  full: "max-w-[90vw]",
};

interface ModalStackEntry {
  id: number;
  closeOnEscape: boolean;
  preventCloseWhileBusy: boolean;
  handleClose: () => void;
  panelRef: React.RefObject<HTMLDivElement | null>;
}

const modalStack: ModalStackEntry[] = [];
let modalIdCounter = 0;

export function Modal({
  isOpen,
  onClose,
  title,
  titleId,
  children,
  size = "md",
  showCloseButton = true,
  closeOnEscape = true,
  closeOnBackdropClick = true,
  preventCloseWhileBusy = false,
  className = "",
  panelClassName = "",
  headerContent,
  footer,
  "aria-describedby": ariaDescribedBy,
}: ModalProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  const previousActiveElement = useRef<HTMLElement | null>(null);
  const scrollLockTokenRef = useRef<symbol | null>(null);
  const modalIdRef = useRef<number>(-1);
  const generatedTitleId = useId();

  const onCloseRef = useRef(onClose);
  const closeOnEscapeRef = useRef(closeOnEscape);
  const preventCloseWhileBusyRef = useRef(preventCloseWhileBusy);
  const closeOnBackdropClickRef = useRef(closeOnBackdropClick);

  useLayoutEffect(() => {
    onCloseRef.current = onClose;
    closeOnEscapeRef.current = closeOnEscape;
    preventCloseWhileBusyRef.current = preventCloseWhileBusy;
    closeOnBackdropClickRef.current = closeOnBackdropClick;
  }, [onClose, closeOnEscape, preventCloseWhileBusy, closeOnBackdropClick]);

  const handleClose = useCallback(() => {
    if (preventCloseWhileBusyRef.current) return;
    onCloseRef.current();
  }, []);

  const isTopmostModal = useCallback(() => {
    return modalStack.length > 0 && modalStack[modalStack.length - 1].id === modalIdRef.current;
  }, []);

  useLayoutEffect(() => {
    if (!isOpen) return;

    modalIdRef.current = ++modalIdCounter;
    const entry: ModalStackEntry = {
      id: modalIdRef.current,
      closeOnEscape: closeOnEscapeRef.current,
      preventCloseWhileBusy: preventCloseWhileBusyRef.current,
      handleClose,
      panelRef,
    };
    modalStack.push(entry);

    previousActiveElement.current = document.activeElement as HTMLElement;
    scrollLockTokenRef.current = acquireScrollLock();

    const panel = panelRef.current;
    if (panel) {
      const focusable = getFocusableElements(panel);
      if (focusable.length > 0) {
        focusable[0].focus();
      } else {
        panel.focus();
      }
    }

    return () => {
      const idx = modalStack.findIndex((e) => e.id === modalIdRef.current);
      if (idx !== -1) {
        modalStack.splice(idx, 1);
      }
      if (scrollLockTokenRef.current) {
        releaseScrollLock(scrollLockTokenRef.current);
        scrollLockTokenRef.current = null;
      }

      if (previousActiveElement.current && previousActiveElement.current.isConnected) {
        previousActiveElement.current.focus();
      }
      previousActiveElement.current = null;
      modalIdRef.current = -1;
    };
  }, [isOpen, handleClose]);

  useEffect(() => {
    if (!isOpen) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (!isTopmostModal()) return;

      if (event.key === "Escape" && closeOnEscapeRef.current) {
        if (preventCloseWhileBusyRef.current) return;
        handleClose();
        return;
      }

      if (panelRef.current) {
        trapFocus(panelRef.current, event);
      }
    };

    const handleFocusIn = (event: FocusEvent) => {
      if (!isTopmostModal()) return;
      const target = event.target as HTMLElement;
      if (panelRef.current && !panelRef.current.contains(target)) {
        event.preventDefault();
        const focusable = getFocusableElements(panelRef.current);
        if (focusable.length > 0) {
          focusable[0].focus();
        } else {
          panelRef.current.focus();
        }
      }
    };

    document.addEventListener("keydown", handleKeyDown);
    document.addEventListener("focusin", handleFocusIn, true);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      document.removeEventListener("focusin", handleFocusIn, true);
    };
  }, [isOpen, isTopmostModal, handleClose]);

  const handleBackdropClick = useCallback(
    (event: React.MouseEvent<HTMLDivElement>) => {
      if (!closeOnBackdropClickRef.current) return;
      if (event.target === event.currentTarget) {
        handleClose();
      }
    },
    [handleClose]
  );

  const handlePanelClick = useCallback((event: React.MouseEvent<HTMLDivElement>) => {
    event.stopPropagation();
  }, []);

  if (!isOpen) return null;

  const panelId = titleId || generatedTitleId;
  const describedBy = ariaDescribedBy ? ` ${ariaDescribedBy}` : "";

  return createPortal(
    <div
      className={`sjaa-modal-backdrop ${className}`}
      onClick={closeOnBackdropClick ? handleBackdropClick : undefined}
    >
      <div
        ref={panelRef}
        className={`sjaa-modal-panel ${SIZE_CLASSES[size]} ${panelClassName}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={panelId}
        aria-describedby={describedBy.trim() || undefined}
        tabIndex={-1}
        onClick={handlePanelClick}
      >
        <div className="sjaa-modal-header flex items-start justify-between gap-3 border-b px-5 py-3" style={{ borderColor: "var(--line)" }}>
          <h2 id={panelId} className="text-base font-bold text-[var(--ink)]">
            {title}
          </h2>
          {showCloseButton && (
            <button
              type="button"
              className="btn btn-ghost btn-sm shrink-0"
              onClick={handleClose}
              aria-label="Close"
              disabled={preventCloseWhileBusy}
            >
              <X className="h-4 w-4" aria-hidden />
            </button>
          )}
        </div>
        {headerContent && (
          <div className="sjaa-modal-header-content px-5 pt-3 pb-3 border-b" style={{ borderColor: "var(--line)" }}>
            {headerContent}
          </div>
        )}
        <div className="sjaa-modal-body p-5">{children}</div>
        {footer && <div className="sjaa-modal-footer">{footer}</div>}
      </div>
    </div>,
    document.body
  );
}