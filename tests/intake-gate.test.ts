import assert from "node:assert/strict";
import test from "node:test";
import { IntakeBusyError, withIntakeSlot } from "../src/lib/intake-gate";

// The gate is process-local state on globalThis. Tests reset it between cases so
// counts never leak. MAX_ACTIVE defaults to 4 and MAX_QUEUE to 250; these tests
// rely on the defaults and the small number of concurrent tasks they schedule.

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
});

test("withIntakeSlot: active count returns to zero after success", async () => {
  resetGate();
  await withIntakeSlot(async () => undefined);
  assert.equal(gateState().active, 0);
});

test("withIntakeSlot: active count returns to zero after failure", async () => {
  resetGate();
  await assert.rejects(
    () => withIntakeSlot(async () => { throw new Error("boom"); }),
    /boom/,
  );
  assert.equal(gateState().active, 0);
});

test("withIntakeSlot: never exceeds MAX_ACTIVE concurrent work", async () => {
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
  assert.equal(gateState().queue.length, 0);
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
});

test("withIntakeSlot: abort while queued removes waiter and rejects", async () => {
  resetGate();
  // Fill MAX_ACTIVE slots with long-running work so the next task must queue.
  const blockers = Array.from({ length: 4 }, () => withIntakeSlot(() => new Promise((r) => setTimeout(r, 50))));
  const controller = new AbortController();
  const queued = withIntakeSlot(async () => 1, { signal: controller.signal });
  // Abort the queued waiter before a slot frees.
  controller.abort();
  await assert.rejects(() => queued, IntakeBusyError);
  await Promise.all(blockers);
  const state = gateState();
  assert.equal(state.active, 0, "active count must be zero after abort + blockers finish");
  assert.equal(state.queue.length, 0, "queue must be empty after abort");
});

test("withIntakeSlot: queue overflow sheds load with IntakeBusyError", async () => {
  resetGate();
  // Occupy all MAX_ACTIVE slots.
  const blockers = Array.from({ length: 4 }, () => withIntakeSlot(() => new Promise((r) => setTimeout(r, 80))));
  // Fill the queue to capacity (250) without awaiting; then one more must reject.
  const queued: Promise<unknown>[] = [];
  for (let i = 0; i < 250; i++) {
    queued.push(withIntakeSlot(async () => undefined).catch(() => undefined));
  }
  await assert.rejects(() => withIntakeSlot(async () => undefined), IntakeBusyError);
  await Promise.all(blockers);
  await Promise.all(queued);
  const state = gateState();
  assert.equal(state.active, 0);
  assert.equal(state.queue.length, 0);
});