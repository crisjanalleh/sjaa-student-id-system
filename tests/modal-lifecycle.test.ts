import assert from "node:assert/strict";
import test from "node:test";
import {
  EXIT_MS,
  isInteractivePhase,
  nextPhaseOnClose,
  phaseAfterExit,
  resolveTabWrap,
  topmostId,
} from "../src/components/modal/modal-logic";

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