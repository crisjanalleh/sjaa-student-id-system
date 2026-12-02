"use client";

import { type ReactNode, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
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
  const exitTimer = useRef(0);
  const onCloseRef = useRef(onClose);

  useLayoutEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  // Ref-free so it can be handed to the render-prop without tripping the
  // "cannot access refs during render" rule. The actual onClose call happens
  // in the effect below, once the exit transition (or reduced-motion skip) ends.
  const requestClose = useCallback(() => {
    setPhase((current) => (current === "open" ? nextPhaseOnClose(prefersReducedMotion()) : current));
  }, []);

  // Mount: scroll lock + initial focus. Unmount: release lock + restore focus.
  useLayoutEffect(() => {
    previousActiveElement.current = document.activeElement as HTMLElement;
    scrollLockTokenRef.current = acquireScrollLock();
    const panel = panelRef.current;
    if (panel) {
      const focusable = getFocusableElements(panel);
      if (focusable.length > 0) focusable[0].focus();
      else panel.focus();
    }
    return () => {
      if (scrollLockTokenRef.current) {
        releaseScrollLock(scrollLockTokenRef.current);
        scrollLockTokenRef.current = null;
      }
      if (previousActiveElement.current && previousActiveElement.current.isConnected) {
        previousActiveElement.current.focus();
      }
      previousActiveElement.current = null;
    };
  }, []);

  // Drive the exit transition, then finalize the close exactly once. Reading
  // onCloseRef here (an effect) is allowed; requestClose stays ref-free.
  useEffect(() => {
    if (phase === "open") return;
    if (phase === "closing") {
      exitTimer.current = window.setTimeout(() => setPhase(phaseAfterExit()), EXIT_MS);
      return () => window.clearTimeout(exitTimer.current);
    }
    onCloseRef.current?.();
  }, [phase]);

  // Keyboard: focus trap + optional Escape.
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (!isInteractivePhase(phase)) return;
      if (event.key === "Escape" && closeOnEscape) {
        event.preventDefault();
        requestClose();
        return;
      }
      if (event.key === "Tab" && panelRef.current) {
        const focusable = getFocusableElements(panelRef.current);
        if (focusable.length === 0) return;
        const activeIndex = focusable.indexOf(document.activeElement as HTMLElement);
        const decision = resolveTabWrap({ activeIndex, count: focusable.length, shiftKey: event.shiftKey });
        if (decision.wrap) {
          event.preventDefault();
          focusable[decision.targetIndex].focus();
        }
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [phase, closeOnEscape, requestClose]);

  if (phase === "closed") return null;

  const interactive = isInteractivePhase(phase);

  return (
    <div
      className="modal-backdrop"
      data-phase={phase}
      inert={!interactive}
      aria-hidden={!interactive || undefined}
      onClick={
        closeOnBackdrop
          ? (event) => {
              if (event.target === event.currentTarget) requestClose();
            }
          : undefined
      }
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