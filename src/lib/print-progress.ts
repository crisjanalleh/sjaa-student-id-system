import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, gt, inArray, sql } from "drizzle-orm";
import { db } from "@/db";
import { applicationListColumns } from "@/db/columns";
import { printBatchItems, printBatchRuns, printBatches, printItemProgress, studentApplications } from "@/db/schema";
import { fullName } from "@/lib/format";
import {
  PRINT_SET_SIZE,
  type PrintDetail,
  type PrintItemRow,
  type PrintItemState,
  type PrintSummary,
} from "@/lib/print-progress-types";
import {
  summariseBatchProgress,
  summariseBatchPage,
  type PrintBatchSummaryRecord,
  type PrintProgressSummaryRow,
} from "@/lib/print-progress-summary";

// A run nobody confirmed (closed tab, crashed browser) is kept for this long so a long bulk run is never
// silently put back in the queue; the admin is asked to confirm or cancel it when they return.
const STALE_MS = 12 * 60 * 60 * 1000;

let tableReady: Promise<unknown> | null = null;
// Ensure legacy installations have the same table definition as the Drizzle schema.
function ensureTable() {
  tableReady ??= (async () => {
    await db.execute(sql`CREATE TABLE IF NOT EXISTS print_batch_runs (
      batch_id INT NOT NULL PRIMARY KEY,
      run_id VARCHAR(36) NOT NULL,
      started_at DATETIME(3) NOT NULL,
      UNIQUE KEY print_batch_runs_run_uq (run_id),
      CONSTRAINT print_batch_runs_batch_fk FOREIGN KEY (batch_id) REFERENCES print_batches(id) ON DELETE CASCADE
    )`);
    await db.execute(sql`CREATE TABLE IF NOT EXISTS print_item_progress (
      batch_item_id INT NOT NULL PRIMARY KEY,
      batch_id INT NOT NULL,
      run_id VARCHAR(36) NULL,
      state VARCHAR(12) NOT NULL,
      updated_at DATETIME(3) NOT NULL,
      INDEX print_item_progress_batch_state_idx (batch_id, state),
      INDEX print_item_progress_run_idx (batch_id, run_id, state),
      INDEX print_item_progress_item_batch_idx (batch_item_id, batch_id),
      CONSTRAINT print_item_progress_batch_item_fk
        FOREIGN KEY (batch_item_id, batch_id)
        REFERENCES print_batch_items(id, batch_id) ON DELETE CASCADE
    )`);
  })().catch((error) => {
    tableReady = null;
    throw error;
  });
  return tableReady;
}

export async function ensurePrintProgressTables() {
  await ensureTable();
}

function cutoff() {
  return new Date(Date.now() - STALE_MS);
}

async function summariesFor(
  batches: PrintBatchSummaryRecord[],
  staleBefore = cutoff(),
): Promise<PrintSummary[]> {
  return summariseBatchPage(
    batches,
    ensureTable,
    async (batchIds, cutoffTime) =>
      (await db
        .select({
          batchId: printItemProgress.batchId,
          state: printItemProgress.state,
          count: sql<number | string>`COUNT(*)`,
        })
        .from(printItemProgress)
        .leftJoin(
          printBatchRuns,
          and(
            eq(printBatchRuns.batchId, printItemProgress.batchId),
            eq(printBatchRuns.runId, printItemProgress.runId),
          ),
        )
        .where(
          and(
            inArray(printItemProgress.batchId, batchIds),
            sql`(${printItemProgress.state} = 'printed' OR (${printItemProgress.state} = 'printing' AND ${printBatchRuns.runId} IS NOT NULL AND ${printBatchRuns.startedAt} > ${cutoffTime}))`,
          ),
        )
        .groupBy(printItemProgress.batchId, printItemProgress.state)) as PrintProgressSummaryRow[],
    staleBefore,
  );
}

export async function listSummariesForBatches(
  batches: PrintBatchSummaryRecord[],
): Promise<PrintSummary[]> {
  return summariesFor(batches);
}

export async function listRecentSummaries(limit = 10): Promise<PrintSummary[]> {
  await ensureTable();
  const batches = await db.select().from(printBatches).orderBy(desc(printBatches.id)).limit(limit);
  return summariesFor(batches);
}

export async function listActiveSummaries(): Promise<PrintSummary[]> {
  await ensureTable();
  const staleBefore = cutoff();
  const active = await db
    .select({ batchId: printBatchRuns.batchId })
    .from(printBatchRuns)
    .where(gt(printBatchRuns.startedAt, staleBefore));
  if (active.length === 0) return [];
  const batches = await db
    .select()
    .from(printBatches)
    .where(inArray(printBatches.id, active.map((row) => row.batchId)));
  return (await summariesFor(batches, staleBefore)).filter((summary) => summary.status === "printing");
}

export async function getPrintDetail(batchId: number): Promise<PrintDetail | null> {
  await ensureTable();
  const [batch] = await db.select().from(printBatches).where(eq(printBatches.id, batchId)).limit(1);
  if (!batch) return null;

  const [items, progress, activeRun] = await Promise.all([
    db
      .select({ itemId: printBatchItems.id, app: applicationListColumns })
      .from(printBatchItems)
      .innerJoin(studentApplications, eq(studentApplications.id, printBatchItems.applicationId))
      .where(eq(printBatchItems.batchId, batchId))
      .orderBy(asc(printBatchItems.id)),
    db.select().from(printItemProgress).where(eq(printItemProgress.batchId, batchId)),
    db.select().from(printBatchRuns).where(eq(printBatchRuns.batchId, batchId)).limit(1),
  ]);

  const staleBefore = cutoff();
  const activeRunId = activeRun[0]?.startedAt > staleBefore ? activeRun[0].runId : null;
  const stateOf = new Map<number, PrintItemState>();
  const summaryCounts = { printed: 0, printing: 0 };
  for (const row of progress) {
    if (row.state === "printed") {
      stateOf.set(row.batchItemId, "printed");
      summaryCounts.printed++;
    } else if (row.state === "printing" && row.runId === activeRunId && activeRunId !== null) {
      stateOf.set(row.batchItemId, "printing");
      summaryCounts.printing++;
    }
  }

  let queuePosition = 0;
  const rows: PrintItemRow[] = items.map(({ itemId, app }, index) => {
    const state: PrintItemState = batch.printedAt ? "printed" : (stateOf.get(itemId) ?? "queued");
    return {
      itemId,
      code: app.applicationCode,
      name: fullName(app),
      gradeLevel: app.gradeLevel,
      setNo: Math.floor(index / PRINT_SET_SIZE) + 1,
      state,
      queuePosition: state === "queued" ? ++queuePosition : null,
    };
  });

  const summary = summariseBatchProgress(batch, [
    { batchId, state: "printed", count: summaryCounts.printed },
    { batchId, state: "printing", count: summaryCounts.printing },
  ]);
  return {
    ...summary,
    setSize: PRINT_SET_SIZE,
    printedAt: batch.printedAt?.toISOString() ?? null,
    activeRunId,
    items: rows,
  };
}

type Failure = { ok: false; status: number; error: string };

export async function startPrintRun(
  batchId: number,
  scope: "all" | number,
): Promise<{ ok: true; started: number; runId: string } | Failure> {
  await ensureTable();
  return db.transaction(async (tx) => {
    const [batch] = await tx.select().from(printBatches).where(eq(printBatches.id, batchId)).for("update").limit(1);
    if (!batch) return { ok: false as const, status: 404, error: "Print batch not found." };
    if (batch.printedAt) {
      return { ok: false as const, status: 409, error: "This batch has already been confirmed as printed." };
    }

    const [items, activeRuns, progress] = await Promise.all([
      tx.select({ id: printBatchItems.id }).from(printBatchItems).where(eq(printBatchItems.batchId, batchId)).orderBy(asc(printBatchItems.id)),
      tx.select().from(printBatchRuns).where(eq(printBatchRuns.batchId, batchId)).limit(1),
      tx.select().from(printItemProgress).where(eq(printItemProgress.batchId, batchId)),
    ]);
    const limit = cutoff();
    const activeRun = activeRuns[0];
    if (activeRun && activeRun.startedAt > limit) {
      return {
        ok: false as const,
        status: 409,
        error: "A print run is still waiting for your confirmation. Confirm or cancel it before starting another.",
      };
    }
    if (activeRun) {
      await tx.delete(printBatchRuns).where(eq(printBatchRuns.batchId, batchId));
    }
    await tx
      .delete(printItemProgress)
      .where(and(eq(printItemProgress.batchId, batchId), eq(printItemProgress.state, "printing")));

    const printed = new Set(progress.filter((row) => row.state === "printed").map((row) => row.batchItemId));
    const targets = items
      .map((item, index) => ({ id: item.id, setNo: Math.floor(index / PRINT_SET_SIZE) + 1 }))
      .filter((item) => !printed.has(item.id) && (scope === "all" || item.setNo === scope));
    if (targets.length === 0) {
      return { ok: false as const, status: 409, error: "There is nothing left to print in that selection." };
    }

    const now = new Date();
    const runId = randomUUID();
    await tx.insert(printBatchRuns).values({ batchId, runId, startedAt: now });
    for (let start = 0; start < targets.length; start += 500) {
      await tx
        .insert(printItemProgress)
        .values(targets.slice(start, start + 500).map((item) => ({ batchItemId: item.id, batchId, runId, state: "printing", updatedAt: now })))
        .onDuplicateKeyUpdate({ set: { batchId, runId, state: "printing", updatedAt: now } });
    }
    return { ok: true as const, started: targets.length, runId };
  });
}

export async function finishPrintRun(
  batchId: number,
  runId: string,
  outcome: "complete" | "cancel",
  failedSets: number[] = [],
): Promise<{ ok: true; changed: number } | Failure> {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(runId)) {
    return { ok: false, status: 409, error: "This print run is stale or no longer active. Refresh the page before continuing." };
  }
  await ensureTable();
  return db.transaction(async (tx) => {
    const [batch] = await tx.select().from(printBatches).where(eq(printBatches.id, batchId)).for("update").limit(1);
    if (!batch) return { ok: false as const, status: 404, error: "Print batch not found." };
    if (batch.printedAt) {
      return { ok: false as const, status: 409, error: "This batch has already been confirmed as printed." };
    }
    const [activeRun] = await tx.select().from(printBatchRuns).where(eq(printBatchRuns.batchId, batchId)).limit(1);
    if (
      !activeRun ||
      activeRun.runId !== runId ||
      activeRun.startedAt <= cutoff()
    ) {
      return {
        ok: false as const,
        status: 409,
        error: "This print run is stale or no longer active. Refresh the page before continuing.",
      };
    }
    const where = and(
      eq(printItemProgress.batchId, batchId),
      eq(printItemProgress.runId, runId),
      eq(printItemProgress.state, "printing"),
    );
    const waiting = await tx.select({ id: printItemProgress.batchItemId }).from(printItemProgress).where(where);
    if (waiting.length === 0) {
      return { ok: false as const, status: 409, error: "No print run is waiting for confirmation." };
    }
    if (outcome === "complete") {
      // Sets the admin reports as failed (jam, misprint) go back to the queue; everything else is kept as printed.
      let failedIds: number[] = [];
      if (failedSets.length > 0) {
        const items = await tx
          .select({ id: printBatchItems.id })
          .from(printBatchItems)
          .where(eq(printBatchItems.batchId, batchId))
          .orderBy(asc(printBatchItems.id));
        const failed = new Set(failedSets);
        const waitingIds = new Set(waiting.map((row) => row.id));
        failedIds = items
          .filter((item, index) => failed.has(Math.floor(index / PRINT_SET_SIZE) + 1) && waitingIds.has(item.id))
          .map((item) => item.id);
      }
      if (failedIds.length > 0) {
        await tx.delete(printItemProgress).where(and(where, inArray(printItemProgress.batchItemId, failedIds)));
      }
      await tx
        .update(printItemProgress)
        .set({ state: "printed", runId: null, updatedAt: new Date() })
        .where(where);
      await tx.delete(printBatchRuns).where(eq(printBatchRuns.batchId, batchId));
      return { ok: true as const, changed: waiting.length - failedIds.length };
    }
    await tx.delete(printItemProgress).where(where);
    await tx.delete(printBatchRuns).where(eq(printBatchRuns.batchId, batchId));
    return { ok: true as const, changed: waiting.length };
  });
}

/** Puts already-printed sets back in the queue (wrong paper, smudged output) without touching other sets. */
export async function reprintSets(batchId: number, sets: number[]): Promise<{ ok: true; changed: number } | Failure> {
  await ensureTable();
  return db.transaction(async (tx) => {
    const [batch] = await tx.select().from(printBatches).where(eq(printBatches.id, batchId)).for("update").limit(1);
    if (!batch) return { ok: false as const, status: 404, error: "Print batch not found." };
    if (batch.printedAt) {
      return { ok: false as const, status: 409, error: "This batch has already been confirmed as printed." };
    }
    const [activeRun] = await tx.select().from(printBatchRuns).where(eq(printBatchRuns.batchId, batchId)).limit(1);
    if (activeRun && activeRun.startedAt > cutoff()) {
      return { ok: false as const, status: 409, error: "Confirm or cancel the print run that is waiting first." };
    }
    const items = await tx
      .select({ id: printBatchItems.id })
      .from(printBatchItems)
      .where(eq(printBatchItems.batchId, batchId))
      .orderBy(asc(printBatchItems.id));
    const wanted = new Set(sets);
    const ids = items.filter((_, index) => wanted.has(Math.floor(index / PRINT_SET_SIZE) + 1)).map((item) => item.id);
    if (ids.length === 0) return { ok: false as const, status: 409, error: "Those sets do not exist in this batch." };
    if (activeRun) await tx.delete(printBatchRuns).where(eq(printBatchRuns.batchId, batchId));
    await tx
      .delete(printItemProgress)
      .where(and(eq(printItemProgress.batchId, batchId), eq(printItemProgress.state, "printing")));
    await tx.delete(printItemProgress).where(and(eq(printItemProgress.batchId, batchId), inArray(printItemProgress.batchItemId, ids)));
    return { ok: true as const, changed: ids.length };
  });
}

type PrintProgressExecutor = Pick<typeof db, "select">;

/** True only when every card in the batch has been confirmed printed set by set. */
export async function allCardsPrinted(
  batchId: number,
  cardCount: number,
  executor: PrintProgressExecutor,
): Promise<boolean> {
  const [row] = await executor
    .select({ n: sql<number>`count(*)` })
    .from(printItemProgress)
    .where(and(eq(printItemProgress.batchId, batchId), eq(printItemProgress.state, "printed")));
  return Number(row?.n ?? 0) >= cardCount;
}
