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
const MAX_WAIT_MS_CAP = 120_000;

// Strict environment parser shared by all three intake settings.
//
// Rules:
//   1. Trim surrounding whitespace before validation.
//   2. Unset or whitespace-only -> the documented default.
//   3. Non-empty explicit value: decimal digits only (reject signs, decimals,
//      exponents, suffixes, partial numbers such as 4workers/2.9/1e2/+4/-1/10ms).
//   4. Convert only after the string-format check, then require Number.isSafeInteger().
//   5. Value must be > 0 and <= the documented maximum.
//   6. Invalid explicit values fail fast with an actionable error naming the
//      setting and its allowed range -- never a silent fallback to the default.
//   7. No secrets or unrelated environment values are included in error messages.
//
// Accepts the raw value as an argument so tests can exercise it purely without
// mutating process-wide environment variables while other tests run.
export function parseIntEnv(
  raw: string | undefined,
  bounds: { name: string; fallback: number; min: number; max: number },
): number {
  const trimmed = raw === undefined ? "" : raw.trim();
  if (trimmed === "") return bounds.fallback;
  if (!/^\d+$/.test(trimmed)) {
    throw new Error(
      `Invalid ${bounds.name}: must be a positive integer between ${bounds.min} and ${bounds.max} (got ${JSON.stringify(raw)}).`,
    );
  }
  const n = Number(trimmed);
  if (!Number.isSafeInteger(n) || n < bounds.min || n > bounds.max) {
    throw new Error(
      `Invalid ${bounds.name}: must be a positive safe integer between ${bounds.min} and ${bounds.max} (got ${JSON.stringify(raw)}).`,
    );
  }
  return n;
}

const MAX_ACTIVE = parseIntEnv(process.env.INTAKE_CONCURRENCY, {
  name: "INTAKE_CONCURRENCY",
  fallback: MAX_ACTIVE_DEFAULT,
  min: 1,
  max: MAX_ACTIVE_CAP,
});

const MAX_QUEUE = parseIntEnv(process.env.INTAKE_QUEUE, {
  name: "INTAKE_QUEUE",
  fallback: MAX_QUEUE_DEFAULT,
  min: 1,
  max: MAX_QUEUE_CAP,
});

function maxWaitMs(): number {
  // The wait setting is validated with the same strict parser as concurrency and
  // queue. It is read here so the existing timeout test can override it via
  // INTAKE_WAIT_MS=40 (a value above the 1-minimum that would otherwise be
  // rejected), while invalid explicit values still fail fast instead of silently
  // falling back to the default.
  return parseIntEnv(process.env.INTAKE_WAIT_MS, {
    name: "INTAKE_WAIT_MS",
    fallback: DEFAULT_MAX_WAIT_MS,
    min: 1,
    max: MAX_WAIT_MS_CAP,
  });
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
