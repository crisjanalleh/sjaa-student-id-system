import type { printBatches } from "@/db/schema";
import type { PrintItemState, PrintSummary } from "@/lib/print-progress-types";

export type PrintBatchSummaryRecord = Pick<
  typeof printBatches.$inferSelect,
  "id" | "batchCode" | "cardCount" | "printedAt" | "createdAt"
>;

export type PrintProgressSummaryRow = {
  batchId: number;
  state: PrintItemState;
  updatedAt: Date;
};

export function summariseBatchProgress(
  batch: PrintBatchSummaryRecord,
  rows: PrintProgressSummaryRow[],
  staleBefore: Date,
): PrintSummary {
  const printed = rows.filter((row) => row.batchId === batch.id && row.state === "printed").length;
  const printing = rows.filter(
    (row) => row.batchId === batch.id && row.state === "printing" && row.updatedAt > staleBefore,
  ).length;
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

/** Builds summaries in the supplied page order; empty pages do not query progress rows. */
export async function summariseBatchPage(
  batches: PrintBatchSummaryRecord[],
  loadProgressRows: (batchIds: number[]) => Promise<PrintProgressSummaryRow[]>,
  staleBefore: Date,
): Promise<PrintSummary[]> {
  if (batches.length === 0) return [];
  const rows = await loadProgressRows(batches.map((batch) => batch.id));
  return batches.map((batch) => summariseBatchProgress(batch, rows, staleBefore));
}
