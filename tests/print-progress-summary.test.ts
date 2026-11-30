import assert from "node:assert/strict";
import test from "node:test";
import {
  summariseBatchPage,
  type PrintBatchSummaryRecord,
  type PrintProgressSummaryRow,
} from "../src/lib/print-progress-summary";

const staleBefore = new Date("2026-11-30T00:00:00.000Z");

function batch(
  id: number,
  cardCount = 3,
  printedAt: Date | null = null,
): PrintBatchSummaryRecord {
  return {
    id,
    batchCode: `B-${id}`,
    cardCount,
    printedAt,
    createdAt: new Date(Date.UTC(2026, 9, (id % 28) + 1)),
  };
}

function pageLoader(rows: PrintProgressSummaryRow[]) {
  const calls: number[][] = [];
  return {
    calls,
    load: async (batchIds: number[]) => {
      calls.push(batchIds);
      return rows.filter((row) => batchIds.includes(row.batchId));
    },
  };
}

test("an older visible page gets progress summaries even when newer batches exist", async () => {
  const visible = [batch(4)];
  const loader = pageLoader([
    { batchId: 4, state: "printed", updatedAt: new Date("2026-10-01T00:00:00.000Z") },
    { batchId: 99, state: "printed", updatedAt: new Date("2026-11-29T00:00:00.000Z") },
  ]);

  const summaries = await summariseBatchPage(visible, loader.load, staleBefore);

  assert.deepEqual(loader.calls, [[4]]);
  assert.equal(summaries[0]?.batchId, 4);
  assert.equal(summaries[0]?.status, "in-progress");
  assert.equal(summaries[0]?.printed, 1);
});

test("alternative sort pages summarize the actual visible batch IDs", async () => {
  // This order represents a page selected by card-count/template sorting.
  const visible = [batch(31, 1), batch(8, 4)];
  const loader = pageLoader([
    { batchId: 31, state: "printed", updatedAt: new Date("2026-11-29T00:00:00.000Z") },
    { batchId: 8, state: "printing", updatedAt: new Date("2026-11-30T00:00:00.001Z") },
    { batchId: 100, state: "printed", updatedAt: new Date("2026-11-29T00:00:00.000Z") },
  ]);

  const summaries = await summariseBatchPage(visible, loader.load, staleBefore);

  assert.deepEqual(loader.calls, [[31, 8]]);
  assert.deepEqual(summaries.map((summary) => summary.batchId), [31, 8]);
  assert.deepEqual(summaries.map((summary) => summary.status), ["ready", "printing"]);
});

test("mixed page receives exactly one summary per batch in supplied order", async () => {
  const visible = [batch(17), batch(3), batch(25)];
  const loader = pageLoader([
    { batchId: 17, state: "printed", updatedAt: new Date("2026-11-29T00:00:00.000Z") },
    { batchId: 25, state: "printing", updatedAt: new Date("2026-11-30T00:00:00.001Z") },
  ]);

  const summaries = await summariseBatchPage(visible, loader.load, staleBefore);

  assert.equal(summaries.length, visible.length);
  assert.deepEqual(summaries.map((summary) => summary.batchId), [17, 3, 25]);
  assert.equal(new Set(summaries.map((summary) => summary.batchId)).size, visible.length);
  assert.deepEqual(summaries.map((summary) => summary.status), ["in-progress", "not-started", "printing"]);
});

test("a batch without progress rows gets a valid not-started summary", async () => {
  const loader = pageLoader([]);
  const [summary] = await summariseBatchPage([batch(12, 5)], loader.load, staleBefore);

  assert.deepEqual(loader.calls, [[12]]);
  assert.deepEqual(
    { status: summary?.status, printed: summary?.printed, printing: summary?.printing, queued: summary?.queued },
    { status: "not-started", printed: 0, printing: 0, queued: 5 },
  );
});

test("empty page returns without asking the data source for an empty IN list", async () => {
  const loader = pageLoader([]);
  assert.deepEqual(await summariseBatchPage([], loader.load, staleBefore), []);
  assert.deepEqual(loader.calls, []);
});

test("stale printing rows are excluded from current printing totals", async () => {
  const loader = pageLoader([
    { batchId: 22, state: "printing", updatedAt: new Date("2026-11-29T23:59:59.999Z") },
  ]);
  const [summary] = await summariseBatchPage([batch(22)], loader.load, staleBefore);

  assert.equal(summary?.status, "not-started");
  assert.equal(summary?.printing, 0);
  assert.equal(summary?.queued, 3);
});

test("a completed batch remains completed with all cards printed", async () => {
  const loader = pageLoader([
    { batchId: 41, state: "printing", updatedAt: new Date("2026-11-29T23:59:00.000Z") },
  ]);
  const [summary] = await summariseBatchPage(
    [batch(41, 3, new Date("2026-11-29T23:00:00.000Z"))],
    loader.load,
    staleBefore,
  );

  assert.deepEqual(
    { status: summary?.status, printed: summary?.printed, printing: summary?.printing, queued: summary?.queued, percent: summary?.percent },
    { status: "completed", printed: 3, printing: 0, queued: 0, percent: 100 },
  );
});
