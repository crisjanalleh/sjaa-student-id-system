import type { printBatches } from "@/db/schema";
import type { PrintItemState, PrintSummary } from "@/lib/print-progress-types";

export type PrintBatchSummaryRecord = Pick<
  typeof printBatches.$inferSelect,
  "id" | "batchCode" | "cardCount" | "printedAt" | "createdAt"
>;

export type PrintProgressSummaryRow = {
  batchId: number;
  state: Exclude<PrintItemState, "queued">;
  count: number | string;
};

type ProgressCounts = Record<"printed" | "printing", number>;

function countsByBatch(rows: PrintProgressSummaryRow[]): Map<number, ProgressCounts> {
  const counts = new Map<number, ProgressCounts>();
  for (const row of rows) {
    const batchCounts = counts.get(row.batchId) ?? { printed: 0, printing: 0 };
    batchCounts[row.state] += Number(row.count);
    counts.set(row.batchId, batchCounts);
  }
  return counts;
}

function summariseBatch(
  batch: PrintBatchSummaryRecord,
  { printed, printing }: ProgressCounts = { printed: 0, printing: 0 },
): PrintSummary {
  const total = batch.cardCount;
  const done = batch.printedAt ? total : Math.min(total, printed);
  const activePrinting = batch.printedAt ? 0 : Math.min(total - done, printing);
  const status: PrintSummary["status"] = batch.printedAt
    ? "completed"
    : activePrinting > 0
      ? "printing"
      : total > 0 && done === total
        ? "ready"
        : done > 0
          ? "in-progress"
          : "not-started";

  return {
    batchId: batch.id,
    batchCode: batch.batchCode,
    total,
    printed: done,
    printing: activePrinting,
    queued: Math.max(0, total - done - activePrinting),
    percent: total === 0 ? 0 : Math.round((done / total) * 100),
    status,
    createdAt: batch.createdAt.toISOString(),
  };
}

export function summariseBatchProgress(
  batch: PrintBatchSummaryRecord,
  rows: PrintProgressSummaryRow[],
): PrintSummary {
  return summariseBatch(batch, countsByBatch(rows).get(batch.id));
}

/** Builds summaries in supplied page order and skips initialization and loading for empty pages. */
export async function summariseBatchPage(
  batches: PrintBatchSummaryRecord[],
  ensureReady: () => Promise<unknown>,
  loadProgressRows: (
    batchIds: number[],
    staleBefore: Date,
  ) => Promise<PrintProgressSummaryRow[]>,
  staleBefore: Date,
): Promise<PrintSummary[]> {
  if (batches.length === 0) return [];
  await ensureReady();
  const rows = await loadProgressRows(batches.map((batch) => batch.id), staleBefore);
  const counts = countsByBatch(rows);
  return batches.map((batch) => summariseBatch(batch, counts.get(batch.id)));
}
