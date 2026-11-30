// Bounds CPU/memory-heavy work (image processing) during submission bursts so the
// server queues briefly and then sheds load with a retryable 503 instead of thrashing.
//
// IMPORTANT: this gate is PROCESS-LOCAL (globalThis). It bounds concurrency
// within a single Node.js process/replica only. A multi-replica deployment does
// NOT get a cluster-wide limit from this mechanism; size each replica's limits
// and the total database/CPU budget accordingly, or front the replicas with a
// shared concurrency limiter at the proxy layer.
const MAX_ACTIVE = Math.max(1, Number(process.env.INTAKE_CONCURRENCY) || 4);
const MAX_QUEUE = Math.max(1, Number(process.env.INTAKE_QUEUE) || 250);
const MAX_WAIT_MS = 25_000;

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
const state = globalThis as typeof globalThis & { __sjaaIntake?: { active: number; queue: Waiter[] } };
const gate = (state.__sjaaIntake ??= { active: 0, queue: [] });

function release() {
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

  if (gate.active >= MAX_ACTIVE) {
    if (gate.queue.length >= MAX_QUEUE) throw new IntakeBusyError();
    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const settle = (fn: () => void) => {
        if (settled) return;
        settled = true;
        cleanup();
        fn();
      };
      const waiter: Waiter = {
        cancelled: false,
        wake: () => settle(resolve),
      };
      const timer = setTimeout(() => {
        waiter.cancelled = true;
        settle(() => reject(new IntakeBusyError()));
      }, MAX_WAIT_MS);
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