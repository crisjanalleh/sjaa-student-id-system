"use client";

import { type ReactNode, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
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

/**
 * Lightweight dialog frame for the student-facing custom dialogs (photo crop,
 * camera capture, submission confirmation, before-sign). It adds the same
 * enter/exit transition, focus trap, focus restoration and scroll locking as the
 * shared Modal WITHOUT changing any surrounding business logic.
 *
 * `children` receives `requestClose`, which plays the exit transition and then
 * invokes `onClose`. When `onClose` is omitted the dialog is non-dismissible
 * (e.g. the terminal submission confirmation).
 */
export default function DialogFrame({
  label,
  onClose,
  closeOnEscape = false,
  closeOnBackdrop = false,
  panelClassName = "",
  children,
}: {
  label: string;
  onClose?: () => void;
  closeOnEscape?: boolean;
  closeOnBackdrop?: boolean;
  panelClassName?: string;
  children: (requestClose: () => void) => ReactNode;
}) {
  const [phase, setPhase] = useState<ModalPhase>("open");
  const panelRef = useRef<HTMLDivElement>(null);
  const previousActiveElement = useRef<HTMLElement | null>(null);
  const scrollLockTokenRef = useRef<symbol | null>(null);
  const overlayIdRef = useRef<number>(-1);
  const exitTimer = useRef(0);
  const onCloseRef = useRef(onClose);
  const closeOnEscapeRef = useRef(closeOnEscape);
  const closeOnBackdropRef = useRef(closeOnBackdrop);

  useLayoutEffect(() => {
    onCloseRef.current = onClose;
    closeOnEscapeRef.current = closeOnEscape;
    closeOnBackdropRef.current = closeOnBackdrop;
  }, [onClose, closeOnEscape, closeOnBackdrop]);

  // Ref-free so it can be handed to the render-prop without tripping the
  // "cannot access refs during render" rule. The actual onClose call happens
  // in the effect below, once the exit transition (or reduced-motion skip) ends.
  const requestClose = useCallback(() => {
    setPhase((current) => (current === "open" ? nextPhaseOnClose(prefersReducedMotion()) : current));
  }, []);

  // When phase transitions to "closed", run the cleanup (focus restore, scroll lock release, stack pop).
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

    // Restore focus to the element that triggered the dialog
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

  // Drive the exit transition, then finalize the close exactly once.
  useEffect(() => {
    if (phase === "open") return;
    if (phase === "closing") {
      exitTimer.current = window.setTimeout(() => setPhase(phaseAfterExit()), EXIT_MS);
      return () => window.clearTimeout(exitTimer.current);
    }
    onCloseRef.current?.();
  }, [phase]);

  // Mount: register with shared overlay stack, acquire scroll lock, initial focus
  useLayoutEffect(() => {
    overlayIdRef.current = registerOverlay({
      closeOnEscape: closeOnEscapeRef.current,
      preventCloseWhileBusy: false,
      handleClose: requestClose,
      panelRef,
      isDialogFrame: true,
    });

    previousActiveElement.current = document.activeElement as HTMLElement;
    scrollLockTokenRef.current = acquireScrollLock();

    const panel = panelRef.current;
    if (panel) {
      const focusable = getFocusableElements(panel);
      if (focusable.length > 0) focusable[0].focus();
      else panel.focus();
    }

    // Release the scroll lock / overlay stack entry on unmount too. Callers
    // often remove the dialog abruptly (e.g. a confirmed photo crop unmounts
    // the modal without the closing phase), so relying on the "closed" effect
    // alone would leak the body scroll lock and break page scrolling.
    return () => {
      if (scrollLockTokenRef.current) {
        releaseScrollLock(scrollLockTokenRef.current);
        scrollLockTokenRef.current = null;
      }
      unregisterOverlay(overlayIdRef.current);
      overlayIdRef.current = -1;
    };
  }, [requestClose]);

  // Keyboard and focusin handlers - only active when dialog is interactive (open phase) and topmost
  useEffect(() => {
    if (!isInteractivePhase(phase)) return;
    if (!isTopmostOverlay(overlayIdRef.current)) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && closeOnEscapeRef.current) {
        event.preventDefault();
        requestClose();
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
  }, [phase, requestClose]);

  // Handler for backdrop click - avoids accessing ref during render
  const handleBackdropClick = useCallback((event: React.MouseEvent<HTMLDivElement>) => {
    if (!closeOnBackdropRef.current) return;
    if (event.target === event.currentTarget) {
      requestClose();
    }
  }, [requestClose]);

  if (phase === "closed") return null;

  const interactive = isInteractivePhase(phase);

  return (
    <div
      className="modal-backdrop"
      data-phase={phase}
      inert={!interactive}
      aria-hidden={!interactive || undefined}
      onClick={closeOnBackdrop ? handleBackdropClick : undefined}
    >
      <div
        ref={panelRef}
        className={`modal-panel ${panelClassName}`}
        data-phase={phase}
        inert={!interactive}
        role="dialog"
        aria-modal="true"
        aria-label={label}
        tabIndex={-1}
      >
        {children(requestClose)}
      </div>
    </div>
  );
}