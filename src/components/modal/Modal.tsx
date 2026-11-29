"use client";

import { createPortal } from "react-dom";
import { type ReactNode, useEffect, useRef, useCallback, useId } from "react";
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

function lockScroll() {
  const scrollY = window.scrollY;
  document.body.style.position = "fixed";
  document.body.style.top = `-${scrollY}px`;
  document.body.style.width = "100%";
  document.body.style.overflow = "hidden";
  return scrollY;
}

function unlockScroll(scrollY: number) {
  document.body.style.position = "";
  document.body.style.top = "";
  document.body.style.width = "";
  document.body.style.overflow = "";
  window.scrollTo(0, scrollY);
}

const SIZE_CLASSES: Record<string, string> = {
  sm: "max-w-sm",
  md: "max-w-md",
  lg: "max-w-lg",
  xl: "max-w-xl",
  full: "max-w-[90vw]",
};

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
  "aria-describedby": ariaDescribedBy,
}: ModalProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  const previousActiveElement = useRef<HTMLElement | null>(null);
  const scrollYRef = useRef<number>(0);
  const isClosingRef = useRef(false);
  const generatedTitleId = useId();

  const handleClose = useCallback(() => {
    if (preventCloseWhileBusy) return;
    isClosingRef.current = true;
    onClose();
  }, [onClose, preventCloseWhileBusy]);

  useEffect(() => {
    if (!isOpen) return;

    previousActiveElement.current = document.activeElement as HTMLElement;
    scrollYRef.current = lockScroll();

    const panel = panelRef.current;
    if (panel) {
      const focusable = getFocusableElements(panel);
      if (focusable.length > 0) {
        focusable[0].focus();
      } else {
        panel.focus();
      }
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && closeOnEscape) {
        if (preventCloseWhileBusy) return;
        handleClose();
      }
      if (panelRef.current) {
        trapFocus(panelRef.current, event);
      }
    };

    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      const wasClosing = isClosingRef.current;
      isClosingRef.current = false;
      if (!wasClosing) {
        unlockScroll(scrollYRef.current);
      }
      if (previousActiveElement.current) {
        previousActiveElement.current.focus();
      }
    };
  }, [isOpen, closeOnEscape, preventCloseWhileBusy, handleClose]);

  useEffect(() => {
    if (!isOpen) return;
    const handleBackdropClick = (event: Event) => {
      if (!closeOnBackdropClick) return;
      if (event.target === event.currentTarget) {
        handleClose();
      }
    };
    const backdrop = document.querySelector(".sjaa-modal-backdrop");
    if (backdrop) {
      backdrop.addEventListener("click", handleBackdropClick);
    }
    return () => {
      if (backdrop) {
        backdrop.removeEventListener("click", handleBackdropClick);
      }
    };
  }, [isOpen, closeOnBackdropClick, handleClose]);

  if (!isOpen) return null;

  const panelId = titleId || generatedTitleId;
  const describedBy = ariaDescribedBy ? ` ${ariaDescribedBy}` : "";

  return createPortal(
    <div
      className={`sjaa-modal-backdrop ${className}`}
      role="dialog"
      aria-modal="true"
      aria-labelledby={panelId}
      aria-describedby={describedBy.trim() || undefined}
      onClick={closeOnBackdropClick ? handleClose : undefined}
    >
      <div
        ref={panelRef}
        className={`sjaa-modal-panel ${SIZE_CLASSES[size]} ${panelClassName}`}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 border-b px-5 py-3" style={{ borderColor: "var(--line)" }}>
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
        <div className="p-5">{children}</div>
      </div>
    </div>,
    document.body
  );
}