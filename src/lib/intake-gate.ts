// Bounds CPU/memory-heavy work (image processing) during submission bursts so the
// server queues briefly and then sheds load with a retryable 503 instead of thrashing.
//
// IMPORTANT: this gate is PROCESS-LOCAL (globalThis). It bounds concurrency
// within a single Node.js process/replica only. A multi-replica deployment does
// NOT get a cluster-wide limit from this mechanism; size each replica's limits
// and the total database/CPU budget accordingly, or front the replicas with a
// shared concurrency limiter at the proxy layer.
//
// State lives on process-level `globalThis.__sjaaIntake` so every route bundle
// loaded in the same process shares one gate. State is read live on every call
// (there is no captured module-level reference), so tests that reset
// `globalThis.__sjaaIntake` observe the same state the gate actually uses.

const MAX_ACTIVE_DEFAULT = 4;
const MAX_QUEUE_DEFAULT = 250;
const DEFAULT_MAX_WAIT_MS = 25_000;

// Conservative per-process upper bounds. Each active slot may hold a Sharp
// image decode/processing buffer (several megabytes), so unbounded concurrency
// risks OOM; queue entries are lightweight closures but still bound growth.
const MAX_ACTIVE_CAP = 64;
const MAX_QUEUE_CAP = 10_000;

function positiveSafeIntEnv(name: string, fallback: number, cap: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === "") return fallback;
  const n = Number.parseInt(raw, 10);
  if (!Number.isSafeInteger(n) || n <= 0 || n > cap) {
    throw new Error(
      `Invalid ${name}: must be a positive safe integer between 1 and ${cap} (got ${JSON.stringify(raw)}).`,
    );
  }
  return n;
}

const MAX_ACTIVE = positiveSafeIntEnv("INTAKE_CONCURRENCY", MAX_ACTIVE_DEFAULT, MAX_ACTIVE_CAP);
const MAX_QUEUE = positiveSafeIntEnv("INTAKE_QUEUE", MAX_QUEUE_DEFAULT, MAX_QUEUE_CAP);

function maxWaitMs(): number {
  const raw = Number.parseInt(process.env.INTAKE_WAIT_MS ?? "", 10);
  return Number.isFinite(raw) && raw > 0 ? raw : DEFAULT_MAX_WAIT_MS;
}

export class IntakeBusyError extends Error {
  constructor() {
    super("The system is receiving many submissions right now.");
    this.name = "IntakeBusyError";
  }
}

type Waiter = {
  wake: () => void;
  cancelled: boolean;
  onAbort?: () => void;
};
type IntakeState = { active: number; queue: Waiter[] };

function intakeState(): IntakeState {
  const st = globalThis as typeof globalThis & { __sjaaIntake?: IntakeState };
  return (st.__sjaaIntake ??= { active: 0, queue: [] });
}

function removeWaiter(queue: Waiter[], waiter: Waiter): boolean {
  const index = queue.indexOf(waiter);
  if (index === -1) return false;
  queue.splice(index, 1);
  return true;
}

function release() {
  const gate = intakeState();
  gate.active--;
  while (gate.queue.length) {
    const next = gate.queue.shift()!;
    if (next.cancelled) continue;
    gate.active++;
    next.wake();
    return;
  }
}
export async function withIntakeSlot<T>(
  work: () => Promise<T>,
  options?: { signal?: AbortSignal },
): Promise<T> {
  const signal = options?.signal;
  // Already-aborted requests never consume capacity.
  if (signal?.aborted) throw new IntakeBusyError();

  const gate = intakeState();
  if (gate.active >= MAX_ACTIVE) {
    if (gate.queue.length >= MAX_QUEUE) throw new IntakeBusyError();
    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const settle = (fn: () => void) => {
        if (settled) return;
        settled = true;
        cleanup();
        // Remove the waiter from the live queue immediately and exactly once so
        // a cancelled/timed-out entry never consumes queue capacity.
        removeWaiter(gate.queue, waiter);
        fn();
      };
      const waiter: Waiter = {
        cancelled: false,
        wake: () => settle(resolve),
      };
      const timer = setTimeout(() => {
        waiter.cancelled = true;
        settle(() => reject(new IntakeBusyError()));
      }, maxWaitMs());
      const onAbort = () => {
        waiter.cancelled = true;
        settle(() => reject(new IntakeBusyError()));
      };
      waiter.onAbort = onAbort;
      if (signal) signal.addEventListener("abort", onAbort, { once: true });
      function cleanup() {
        clearTimeout(timer);
        if (signal && waiter.onAbort) signal.removeEventListener("abort", waiter.onAbort);
      }
      gate.queue.push(waiter);
    });
  } else {
    gate.active++;
  }
  try {
    return await work();
  } finally {
    release();
  }
}
