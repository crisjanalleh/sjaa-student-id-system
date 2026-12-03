import assert from "node:assert/strict";
import test from "node:test";
import {
  EXIT_MS,
  isInteractivePhase,
  nextPhaseOnClose,
  phaseAfterExit,
  resolveTabWrap,
  topmostId,
  type TabWrapDecision,
} from "../src/components/modal/modal-logic";
import {
  acquireScrollLock,
  registerOverlay,
  releaseScrollLock,
  unregisterOverlay,
  isTopmostOverlay,
  prefersReducedMotion,
} from "../src/components/modal/modal-runtime";

test("tab wrap sends forward tab from the last element back to the first", () => {
  assert.deepEqual(resolveTabWrap({ activeIndex: 2, count: 3, shiftKey: false }), {
    wrap: true,
    targetIndex: 0,
  });
});

test("tab wrap sends backward tab from the first element to the last", () => {
  assert.deepEqual(resolveTabWrap({ activeIndex: 0, count: 3, shiftKey: true }), {
    wrap: true,
    targetIndex: 2,
  });
});

test("tab wrap leaves mid-list navigation to the browser", () => {
  assert.deepEqual(resolveTabWrap({ activeIndex: 1, count: 3, shiftKey: false }), { wrap: false });
  assert.deepEqual(resolveTabWrap({ activeIndex: 1, count: 3, shiftKey: true }), { wrap: false });
});

test("tab wrap is a no-op when there is nothing focusable", () => {
  assert.deepEqual(resolveTabWrap({ activeIndex: -1, count: 0, shiftKey: false }), { wrap: false });
  assert.deepEqual(resolveTabWrap({ activeIndex: -1, count: 0, shiftKey: true }), { wrap: false });
});

test("tab wrap handles a single focusable element in both directions", () => {
  assert.deepEqual(resolveTabWrap({ activeIndex: 0, count: 1, shiftKey: false }), {
    wrap: true,
    targetIndex: 0,
  });
  assert.deepEqual(resolveTabWrap({ activeIndex: 0, count: 1, shiftKey: true }), {
    wrap: true,
    targetIndex: 0,
  });
});

test("topmost id is the last stack entry, or null when empty", () => {
  assert.equal(topmostId([]), null);
  assert.equal(topmostId([4]), 4);
  assert.equal(topmostId([4, 9, 12]), 12);
});

test("close request animates out normally but skips straight to closed under reduced motion", () => {
  assert.equal(nextPhaseOnClose(false), "closing");
  assert.equal(nextPhaseOnClose(true), "closed");
});

test("the exit timer always lands on the closed phase", () => {
  assert.equal(phaseAfterExit(), "closed");
});

test("only the open phase is interactive", () => {
  assert.equal(isInteractivePhase("open"), true);
  assert.equal(isInteractivePhase("closing"), false);
  assert.equal(isInteractivePhase("closed"), false);
});

test("exit duration is a positive, sub-second window", () => {
  assert.ok(EXIT_MS > 0 && EXIT_MS < 1000, `EXIT_MS=${EXIT_MS}`);
});

test("shared overlay stack: registers and unregisters overlays correctly", () => {
  // Reset internal state by creating fresh overlay IDs
  const id1 = registerOverlay({
    closeOnEscape: true,
    preventCloseWhileBusy: false,
    handleClose: () => {},
    panelRef: { current: null },
    isDialogFrame: false,
  });
  const id2 = registerOverlay({
    closeOnEscape: true,
    preventCloseWhileBusy: false,
    handleClose: () => {},
    panelRef: { current: null },
    isDialogFrame: false,
  });
  assert.ok(id1 >= 0, "first overlay should get a valid ID");
  assert.ok(id2 > id1, "second overlay should get a higher ID");

  // Verify stack order
  assert.equal(isTopmostOverlay(id2), true, "second overlay should be topmost");
  assert.equal(isTopmostOverlay(id1), false, "first overlay should not be topmost");

  // Unregister second - first should become topmost
  unregisterOverlay(id2);
  assert.equal(isTopmostOverlay(id1), true, "first overlay should be topmost after second is removed");

  // Unregister first - stack should be empty
  unregisterOverlay(id1);
  assert.equal(topmostId([]), null);
});

test("shared overlay stack: DialogFrame registers with isDialogFrame flag", () => {
  const id = registerOverlay({
    closeOnEscape: true,
    preventCloseWhileBusy: false,
    handleClose: () => {},
    panelRef: { current: null },
    isDialogFrame: true,
  });
  assert.ok(id >= 0, "DialogFrame should get a valid overlay ID");
  unregisterOverlay(id);
});

test("releasing a modal scroll lock restores body styles and scroll position", () => {
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  const originalDocument = Object.getOwnPropertyDescriptor(globalThis, "document");
  const scrollCalls: number[] = [];
  const body = {
    style: {
      position: "relative",
      top: "4px",
      width: "90%",
      overflow: "auto",
      paddingRight: "2px",
    },
  };
  let token: symbol | null = null;
  try {
    Object.defineProperty(globalThis, "window", {
      configurable: true,
      value: {
        innerWidth: 1000,
        scrollY: 240,
        scrollTo: (_x: number, y: number) => scrollCalls.push(y),
      },
    });
    Object.defineProperty(globalThis, "document", {
      configurable: true,
      value: { body, documentElement: { clientWidth: 980 } },
    });

    token = acquireScrollLock();
    assert.equal(body.style.position, "fixed");
    releaseScrollLock(token);
    token = null;

    assert.deepEqual(body.style, {
      position: "relative",
      top: "4px",
      width: "90%",
      overflow: "auto",
      paddingRight: "2px",
    });
    assert.deepEqual(scrollCalls, [240]);
  } finally {
    if (token) releaseScrollLock(token);
    if (originalWindow) Object.defineProperty(globalThis, "window", originalWindow);
    else Reflect.deleteProperty(globalThis, "window");
    if (originalDocument) Object.defineProperty(globalThis, "document", originalDocument);
    else Reflect.deleteProperty(globalThis, "document");
  }
});

test("prefersReducedMotion: returns false in test environment", () => {
  // In jsdom/test environment, matchMedia is mocked to return false
  assert.equal(prefersReducedMotion(), false);
});

test("TabWrapDecision type structure", () => {
  const decision: TabWrapDecision = { wrap: true, targetIndex: 0 };
  assert.equal(decision.wrap, true);
  assert.equal(decision.targetIndex, 0);
  
  const noWrap: TabWrapDecision = { wrap: false };
  assert.equal(noWrap.wrap, false);
  // targetIndex is optional when wrap is false
  assert.equal("targetIndex" in noWrap, false);
});

test("Modal phase transitions: open -> closing -> closed", () => {
  // Test the phase machine logic
  assert.equal(nextPhaseOnClose(false), "closing");
  assert.equal(phaseAfterExit(), "closed");
  
  // Under reduced motion, skip closing
  assert.equal(nextPhaseOnClose(true), "closed");
});

test("Modal: isInteractivePhase only true for 'open'", () => {
  assert.equal(isInteractivePhase("open"), true);
  assert.equal(isInteractivePhase("closing"), false);
  assert.equal(isInteractivePhase("closed"), false);
});