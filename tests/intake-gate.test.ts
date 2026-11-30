import assert from "node:assert/strict";
import test from "node:test";
import { IntakeBusyError, withIntakeSlot } from "../src/lib/intake-gate";

// The gate is process-local state on globalThis.__sjaaIntake. Tests reset that
// property between cases. Because the gate reads globalThis.__sjaaIntake live on
// every call (no captured module-level reference), the implementation and these
// assertions always inspect the same live state. MAX_ACTIVE defaults to 4 and
// MAX_QUEUE to 250.

type GateState = { active: number; queue: unknown[] };
function gateState(): GateState {
  return (globalThis as unknown as { __sjaaIntake: GateState }).__sjaaIntake;
}
function resetGate() {
  (globalThis as unknown as { __sjaaIntake?: GateState }).__sjaaIntake = { active: 0, queue: [] };
}

test("withIntakeSlot: runs work and returns its value", async () => {
  resetGate();
  const result = await withIntakeSlot(async () => 42);
  assert.equal(result, 42);
  assert.equal(gateState().active, 0);
  assert.equal(gateState().queue.length, 0);
});

test("withIntakeSlot: active count returns to zero after success", async () => {
  resetGate();
  await withIntakeSlot(async () => undefined);
  assert.equal(gateState().active, 0);
  assert.equal(gateState().queue.length, 0);
});

test("withIntakeSlot: active count returns to zero after failure", async () => {
  resetGate();
  await assert.rejects(
    () => withIntakeSlot(async () => { throw new Error("boom"); }),
    /boom/,
  );
  assert.equal(gateState().active, 0);
  assert.equal(gateState().queue.length, 0);
});

test("withIntakeSlot: never exceeds MAX_ACTIVE concurrent work and queue drains to zero", async () => {
  resetGate();
  let active = 0;
  let maxActive = 0;
  const work = async () => {
    active++;
    maxActive = Math.max(maxActive, active);
    await new Promise((r) => setTimeout(r, 5));
    active--;
  };
  // Schedule more tasks than MAX_ACTIVE (4); the gate must cap concurrency.
  await Promise.all(Array.from({ length: 12 }, () => withIntakeSlot(work)));
  assert.ok(maxActive <= 4, `maxActive ${maxActive} must be <= 4`);
  assert.equal(gateState().active, 0);
  assert.equal(gateState().queue.length, 0, "all queued waiters must be drained");
});

test("withIntakeSlot: rejects immediately when already aborted", async () => {
  resetGate();
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(
    () => withIntakeSlot(async () => 1, { signal: controller.signal }),
    IntakeBusyError,
  );
  assert.equal(gateState().active, 0);
  assert.equal(gateState().queue.length, 0);
});

test("withIntakeSlot: abort while queued removes waiter and rejects", async () => {
  resetGate();
  // Fill MAX_ACTIVE slots with long-running work so the next task must queue.
  const blockers = Array.from({ length: 4 }, () => withIntakeSlot(() => new Promise((r) => setTimeout(r, 50))));
  await new Promise((r) => setTimeout(r, 5));
  const controller = new AbortController();
  const queued = withIntakeSlot(async () => 1, { signal: controller.signal });
  await new Promise((r) => setTimeout(r, 5));
  // Abort the queued waiter before a slot frees.
  controller.abort();
  await assert.rejects(() => queued, IntakeBusyError);
  // Allow the settle microtask to complete.
  await new Promise((r) => setTimeout(r, 5));
  const state = gateState();
  assert.equal(state.active, 4, "blockers still hold their permits");
  assert.equal(state.queue.length, 0, "aborted waiter must be removed from the live queue");
  await Promise.all(blockers);
  assert.equal(gateState().active, 0);
  assert.equal(gateState().queue.length, 0);
});

test("withIntakeSlot: aborted waiter frees queue capacity for new work", async () => {
  resetGate();
  const blockers = Array.from({ length: 4 }, () => withIntakeSlot(() => new Promise((r) => setTimeout(r, 80))));
  await new Promise((r) => setTimeout(r, 5));
  const controller = new AbortController();
  const queued = withIntakeSlot(async () => 1, { signal: controller.signal });
  await new Promise((r) => setTimeout(r, 5));
  controller.abort();
  await assert.rejects(() => queued, IntakeBusyError);
  await new Promise((r) => setTimeout(r, 5));
  // The cancelled entry must not consume queue capacity: a new waiter can be
  // accepted even while all active slots remain occupied.
  assert.equal(gateState().queue.length, 0, "cancelled waiter must not occupy the queue");
  assert.equal(gateState().active, 4, "blockers still hold their permits");
  const extra = withIntakeSlot(async () => 2);
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(gateState().queue.length, 1, "new waiter is queued after cancellation freed capacity");
  await Promise.all([...blockers, extra]);
  assert.equal(gateState().active, 0);
  assert.equal(gateState().queue.length, 0);
});

test("withIntakeSlot: timeout removes waiter from queue and frees capacity", async () => {
  const originalWaitMs = process.env.INTAKE_WAIT_MS;
  process.env.INTAKE_WAIT_MS = "40";
  try {
    resetGate();
    const blockers = Array.from({ length: 4 }, () => withIntakeSlot(() => new Promise((r) => setTimeout(r, 200))));
    await new Promise((r) => setTimeout(r, 5));
    const queued = withIntakeSlot(async () => 1);
    await new Promise((r) => setTimeout(r, 5));
    let queuedError: unknown = null;
    try {
      await queued;
    } catch (err) {
      queuedError = err;
    }
    assert.ok(queuedError instanceof IntakeBusyError, "queued waiter must reject with IntakeBusyError");
    // Wait past the injected 40 ms timeout so settlement completes.
    await new Promise((r) => setTimeout(r, 60));
    const state = gateState();
    assert.equal(state.active, 4, "blockers still hold their permits");
    assert.equal(state.queue.length, 0, "timed-out waiter must be removed from the live queue");
    // Restore the default wait duration so the probe waiter below is not timed
    // out by the injected 40 ms before the 200 ms blockers release a slot.
    if (originalWaitMs === undefined) delete process.env.INTAKE_WAIT_MS;
    else process.env.INTAKE_WAIT_MS = originalWaitMs;
    // A new waiter can be queued because the timed-out entry no longer consumes
    // queue capacity.
    const extra = withIntakeSlot(async () => 2);
    await new Promise((r) => setTimeout(r, 5));
    assert.equal(gateState().queue.length, 1, "new waiter is queued after timeout freed capacity");
    await Promise.all([...blockers, extra]);
    assert.equal(gateState().active, 0);
    assert.equal(gateState().queue.length, 0);
  } finally {
    if (originalWaitMs === undefined) delete process.env.INTAKE_WAIT_MS;
    else process.env.INTAKE_WAIT_MS = originalWaitMs;
  }
});

test("withIntakeSlot: queue overflow sheds load with IntakeBusyError", async () => {
  resetGate();
  // Occupy all MAX_ACTIVE slots with long-running work so no slot frees before the
  // overflow check runs.
  const blockers = Array.from({ length: 4 }, () => withIntakeSlot(() => new Promise((r) => setTimeout(r, 200))));
  await new Promise((r) => setTimeout(r, 5));
  // Fill the queue to capacity (250) without awaiting.
  const queued: Promise<unknown>[] = [];
  for (let i = 0; i < 250; i++) {
    queued.push(withIntakeSlot(async () => undefined).catch(() => undefined));
  }
  await new Promise((r) => setTimeout(r, 10));
  // One more must reject immediately instead of joining a full queue.
  let overflowError: unknown = null;
  try {
    await withIntakeSlot(async () => undefined);
  } catch (err) {
    overflowError = err;
  }
  assert.ok(overflowError instanceof IntakeBusyError, "overflow must reject with IntakeBusyError");
  assert.equal(gateState().queue.length, 250, "queue must be exactly full before overflow rejection");
  await Promise.all(blockers);
  await Promise.all(queued);
  const state = gateState();
  assert.equal(state.active, 0);
  assert.equal(state.queue.length, 0);
});
