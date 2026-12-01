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

function aggregate(
  batchId: number,
  state: PrintProgressSummaryRow["state"],
  count: number | string,
): PrintProgressSummaryRow {
  return { batchId, state, count };
}

function pageLoader(rows: PrintProgressSummaryRow[]) {
  const calls: { batchIds: number[]; staleBefore: Date }[] = [];
  return {
    calls,
    load: async (batchIds: number[], cutoff: Date) => {
      calls.push({ batchIds, staleBefore: cutoff });
      return rows.filter((row) => batchIds.includes(row.batchId));
    },
  };
}

const ready = async () => {};

test("an older visible page gets progress summaries when newer batches exist", async () => {
  const visible = [batch(4)];
  const loader = pageLoader([
    aggregate(4, "printed", 1),
    aggregate(99, "printed", 3),
  ]);

  const summaries = await summariseBatchPage(visible, ready, loader.load, staleBefore);

  assert.deepEqual(loader.calls, [{ batchIds: [4], staleBefore }]);
  assert.equal(summaries[0]?.batchId, 4);
  assert.equal(summaries[0]?.status, "in-progress");
  assert.equal(summaries[0]?.printed, 1);
});

test("summaries follow the supplied page order rather than aggregate order", async () => {
  const visible = [batch(31, 1), batch(8, 4)];
  const loader = pageLoader([
    aggregate(8, "printing", 1),
    aggregate(31, "printed", 1),
  ]);

  const summaries = await summariseBatchPage(visible, ready, loader.load, staleBefore);

  assert.deepEqual(summaries.map((summary) => summary.batchId), [31, 8]);
  assert.deepEqual(summaries.map((summary) => summary.status), ["ready", "printing"]);
});

test("one aggregate load receives all visible IDs and returns one summary per batch", async () => {
  const visible = [batch(17), batch(3), batch(25)];
  const loader = pageLoader([
    aggregate(17, "printed", 1),
    aggregate(25, "printing", 2),
  ]);

  const summaries = await summariseBatchPage(visible, ready, loader.load, staleBefore);

  assert.equal(loader.calls.length, 1);
  assert.deepEqual(loader.calls[0]?.batchIds, [17, 3, 25]);
  assert.equal(summaries.length, visible.length);
  assert.deepEqual(summaries.map((summary) => summary.batchId), [17, 3, 25]);
  assert.deepEqual(summaries.map((summary) => summary.status), ["in-progress", "not-started", "printing"]);
});

test("a batch without progress aggregates gets a not-started summary", async () => {
  const loader = pageLoader([]);
  const [summary] = await summariseBatchPage([batch(12, 5)], ready, loader.load, staleBefore);

  assert.deepEqual(
    { status: summary?.status, printed: summary?.printed, printing: summary?.printing, queued: summary?.queued },
    { status: "not-started", printed: 0, printing: 0, queued: 5 },
  );
});

test("empty pages skip both table initialization and aggregate loading", async () => {
  let readyCalls = 0;
  const loader = pageLoader([]);
  const summaries = await summariseBatchPage(
    [],
    async () => { readyCalls++; },
    loader.load,
    staleBefore,
  );

  assert.deepEqual(summaries, []);
  assert.equal(readyCalls, 0);
  assert.deepEqual(loader.calls, []);
});

test("the aggregate loader receives the cutoff and excludes stale printing counts", async () => {
  const calls: { batchIds: number[]; cutoff: Date }[] = [];
  const staleUpdatedAt = new Date("2026-11-29T23:59:59.999Z");
  const loadAggregates = async (batchIds: number[], cutoff: Date) => {
    calls.push({ batchIds, cutoff });
    return staleUpdatedAt > cutoff ? [aggregate(22, "printing", 1)] : [];
  };

  const [summary] = await summariseBatchPage([batch(22)], ready, loadAggregates, staleBefore);

  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0], { batchIds: [22], cutoff: staleBefore });
  assert.equal(summary?.status, "not-started");
  assert.equal(summary?.printing, 0);
  assert.equal(summary?.queued, 3);
});

test("a completed batch overrides per-card progress", async () => {
  const loader = pageLoader([aggregate(41, "printing", 1)]);
  const [summary] = await summariseBatchPage(
    [batch(41, 3, new Date("2026-11-29T23:00:00.000Z"))],
    ready,
    loader.load,
    staleBefore,
  );

  assert.deepEqual(
    { status: summary?.status, printed: summary?.printed, printing: summary?.printing, queued: summary?.queued, percent: summary?.percent },
    { status: "completed", printed: 3, printing: 0, queued: 0, percent: 100 },
  );
});

test("numeric and string-like aggregate counts are normalized", async () => {
  const loader = pageLoader([
    aggregate(52, "printed", "2"),
    aggregate(52, "printing", 1),
  ]);
  const [summary] = await summariseBatchPage([batch(52)], ready, loader.load, staleBefore);

  assert.deepEqual(
    { status: summary?.status, printed: summary?.printed, printing: summary?.printing, queued: summary?.queued },
    { status: "printing", printed: 2, printing: 1, queued: 0 },
  );
});

test("zero-card batches have no invalid percentage", async () => {
  const loader = pageLoader([]);
  const [summary] = await summariseBatchPage([batch(61, 0)], ready, loader.load, staleBefore);

  assert.equal(summary?.status, "not-started");
  assert.equal(summary?.percent, 0);
  assert.equal(Number.isFinite(summary?.percent), true);
});
