"use client";

import { createPortal } from "react-dom";
import { type ReactNode, useEffect, useRef, useCallback, useId, useLayoutEffect, useState } from "react";
import { X } from "lucide-react";
import {
  acquireScrollLock,
  releaseScrollLock,
  getFocusableElements,
  prefersReducedMotion,
  registerOverlay,
  unregisterOverlay,
  isTopmostOverlay,
  handleTabTrap,
  handleFocusContainment,
} from "./modal-runtime";
import {
  EXIT_MS,
  isInteractivePhase,
  nextPhaseOnClose,
  phaseAfterExit,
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
  headerContent,
  footer,
  "aria-describedby": ariaDescribedBy,
}: ModalProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  const previousActiveElement = useRef<HTMLElement | null>(null);
  const scrollLockTokenRef = useRef<symbol | null>(null);
  const overlayIdRef = useRef<number>(-1);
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

  // When phase transitions to "closed", run the cleanup (focus restore, scroll lock release, stack pop).
  // This useLayoutEffect runs after the closing phase has completed its EXIT_MS timeout.
  useLayoutEffect(() => {
    if (phase !== "closed") return;
    if (prevPhaseRef.current !== "closing" && prevPhaseRef.current !== "open") return;

    // Unregister from shared overlay stack
    unregisterOverlay(overlayIdRef.current);

    // Release scroll lock
    if (scrollLockTokenRef.current) {
      releaseScrollLock(scrollLockTokenRef.current);
      scrollLockTokenRef.current = null;
    }

    // Restore focus to the element that triggered the modal
    if (previousActiveElement.current && previousActiveElement.current.isConnected) {
      previousActiveElement.current.focus();
    }
    previousActiveElement.current = null;
    overlayIdRef.current = -1;
  }, [phase]);

  // Track previous phase to know when we transition from closing -> closed
  const prevPhaseRef = useRef<ModalPhase>("closed");
  useLayoutEffect(() => {
    // eslint-disable-next-line react-hooks/immutability
    prevPhaseRef.current = phase;
  }, [phase]);

  // Handle the exit transition timer
  useEffect(() => {
    if (phase !== "closing") return;
    exitTimer.current = window.setTimeout(() => setPhase(phaseAfterExit()), EXIT_MS);
    return () => window.clearTimeout(exitTimer.current);
  }, [phase]);

  const handleClose = useCallback(() => {
    if (preventCloseWhileBusyRef.current) return;
    onCloseRef.current();
  }, []);

  // Mount: register with shared overlay stack, acquire scroll lock, focus first element
  useLayoutEffect(() => {
    if (!isOpen) return;

    overlayIdRef.current = registerOverlay({
      closeOnEscape: closeOnEscapeRef.current,
      preventCloseWhileBusy: preventCloseWhileBusyRef.current,
      handleClose,
      panelRef,
      isDialogFrame: false,
    });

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
  }, [isOpen, handleClose]);

  useLayoutEffect(() => {
    return () => {
      if (overlayIdRef.current >= 0) {
        unregisterOverlay(overlayIdRef.current);
        overlayIdRef.current = -1;
      }
      if (scrollLockTokenRef.current) {
        releaseScrollLock(scrollLockTokenRef.current);
        scrollLockTokenRef.current = null;
      }
    };
  }, []);

  // Keyboard and focusin handlers - only active when modal is interactive (open phase) and topmost
  useEffect(() => {
    if (!isInteractivePhase(phase)) return;
    if (!isTopmostOverlay(overlayIdRef.current)) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && closeOnEscapeRef.current) {
        if (preventCloseWhileBusyRef.current) return;
        handleClose();
        return;
      }

      if (panelRef.current) {
        handleTabTrap(panelRef, event);
      }
    };

    const handleFocusIn = (event: FocusEvent) => {
      handleFocusContainment(panelRef, event);
    };

    document.addEventListener("keydown", handleKeyDown);
    document.addEventListener("focusin", handleFocusIn, true);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      document.removeEventListener("focusin", handleFocusIn, true);
    };
  }, [phase, handleClose]);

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