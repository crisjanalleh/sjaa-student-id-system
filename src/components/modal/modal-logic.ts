// Pure, DOM-free modal lifecycle helpers. Kept side-effect free so they can be
// unit-tested with the existing node:test harness (see tests/modal-lifecycle.test.ts).

export type ModalPhase = "open" | "closing" | "closed";

/** Duration of the exit transition, kept in sync with --motion-medium in globals.css. */
export const EXIT_MS = 190;

export type TabWrapDecision =
  | { wrap: true; targetIndex: number }
  | { wrap: false };

/**
 * Decide whether Tab/Shift+Tab must wrap to the other end of the focusable list.
 * `activeIndex` is the index of the currently focused element within the trap.
 */
export function resolveTabWrap(params: {
  activeIndex: number;
  count: number;
  shiftKey: boolean;
}): TabWrapDecision {
  const { activeIndex, count, shiftKey } = params;
  if (count <= 0) return { wrap: false };
  if (shiftKey && activeIndex <= 0) return { wrap: true, targetIndex: count - 1 };
  if (!shiftKey && activeIndex >= count - 1) return { wrap: true, targetIndex: 0 };
  return { wrap: false };
}

/** Topmost modal id in a stack where the last element is the top. */
export function topmostId(stack: readonly number[]): number | null {
  return stack.length > 0 ? stack[stack.length - 1] : null;
}

/** Phase to enter when a close is requested, honouring reduced-motion. */
export function nextPhaseOnClose(reducedMotion: boolean): ModalPhase {
  return reducedMotion ? "closed" : "closing";
}

/** Phase after the exit transition timer elapses. */
export function phaseAfterExit(): ModalPhase {
  return "closed";
}

/** Only the "open" phase accepts focus and interaction. */
export function isInteractivePhase(phase: ModalPhase): boolean {
  return phase === "open";
}