"use client";

import { createPortal } from "react-dom";
import { type ReactNode, useEffect, useRef, useCallback, useId, useLayoutEffect, useState } from "react";
import { X } from "lucide-react";
import {
  acquireScrollLock,
  releaseScrollLock,
  getFocusableElements,
  prefersReducedMotion,
} from "./modal-runtime";
import {
  EXIT_MS,
  isInteractivePhase,
  nextPhaseOnClose,
  phaseAfterExit,
  resolveTabWrap,
  type ModalPhase,
} from "./modal-logic";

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

function trapFocus(container: HTMLElement, event: KeyboardEvent) {
  if (event.key !== "Tab") return;

  const focusable = getFocusableElements(container);
  if (focusable.length === 0) return;

  const activeIndex = focusable.indexOf(document.activeElement as HTMLElement);
  const decision = resolveTabWrap({ activeIndex, count: focusable.length, shiftKey: event.shiftKey });
  if (decision.wrap) {
    event.preventDefault();
    focusable[decision.targetIndex].focus();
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
  const [phase, setPhase] = useState<ModalPhase>(isOpen ? "open" : "closed");
  const [prevIsOpen, setPrevIsOpen] = useState(isOpen);
  const exitTimer = useRef(0);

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

  // Drive the open -> closing -> closed lifecycle so the panel can animate out.
  // Uses React's "store previous props in state" pattern (guarded setState
  // during render) instead of a synchronous setState inside an effect.
  if (isOpen !== prevIsOpen) {
    setPrevIsOpen(isOpen);
    if (isOpen) {
      setPhase("open");
    } else {
      setPhase((current) => (current === "open" ? nextPhaseOnClose(prefersReducedMotion()) : current));
    }
  }

  useEffect(() => {
    if (phase !== "closing") return;
    exitTimer.current = window.setTimeout(() => setPhase(phaseAfterExit()), EXIT_MS);
    return () => window.clearTimeout(exitTimer.current);
  }, [phase]);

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

  if (phase === "closed") return null;

  const interactive = isInteractivePhase(phase);
  const panelId = titleId || generatedTitleId;
  const describedBy = ariaDescribedBy ? ` ${ariaDescribedBy}` : "";

  return createPortal(
    <div
      className={`sjaa-modal-backdrop ${className}`}
      data-phase={phase}
      inert={!interactive}
      aria-hidden={!interactive || undefined}
      onClick={closeOnBackdropClick ? handleBackdropClick : undefined}
    >
      <div
        ref={panelRef}
        className={`sjaa-modal-panel ${SIZE_CLASSES[size]} ${panelClassName}`}
        data-phase={phase}
        inert={!interactive}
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