import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { and, eq, inArray } from "drizzle-orm";
import { db, pool } from "@/db";
import {
  adminUsers,
  printBatchItems,
  printBatchRuns,
  printBatches,
  printItemProgress,
  studentApplications,
} from "@/db/schema";
import {
  allCardsPrinted,
  ensurePrintProgressTables,
  finishPrintRun,
  getPrintDetail,
  startPrintRun,
} from "@/lib/print-progress";

const testUrl = process.env.TEST_DATABASE_URL;
if (!testUrl) {
  throw new Error("TEST_DATABASE_URL is required and must point to a local database ending in '_test'.");
}
if (process.env.DATABASE_URL !== testUrl) {
  throw new Error("DATABASE_URL must equal TEST_DATABASE_URL before database modules are imported.");
}
const parsedTestUrl = new URL(testUrl);
const normalizedHost = parsedTestUrl.hostname.replace(/^\[|\]$/g, "").toLowerCase();
if (
  parsedTestUrl.protocol !== "mysql:" ||
  !["localhost", "127.0.0.1", "::1"].includes(normalizedHost) ||
  !decodeURIComponent(parsedTestUrl.pathname.slice(1)).endsWith("_test")
) {
  throw new Error("Refusing to run print-progress integration tests against a non-local test database.");
}

const fixtureTag = randomUUID().replaceAll("-", "").slice(0, 10);
const appIds: number[] = [];
const batchIds: number[] = [];
let adminId = 0;

const templateSnapshot = {
  schoolYear: "2026-2027",
  orientation: "portrait" as const,
  showTrackStrand: true,
  showEmergencyContact: true,
  signatoryName: "Integration Test",
  signatoryTitle: "Principal",
  designSettings: {
    signatorySignature: null,
    signatoryScale: 1,
    signatoryOffsetX: 0,
    signatoryOffsetY: 0,
    nameFontSize: 14,
    detailFontScale: 1,
    nameOffsetX: 0,
    nameOffsetY: 0,
    photoScale: 1,
    photoOffsetX: 0,
    photoOffsetY: 0,
  },
  documentSchemaVersion: 1,
};

async function createBatch(label: string, count: number): Promise<{ id: number; itemIds: number[] }> {
  const [batch] = await db
    .insert(printBatches)
    .values({
      batchCode: `RUN-${fixtureTag}-${label}`,
      createdByAdminId: adminId,
      templateVersion: 1,
      templateSnapshot,
      cardCount: count,
    })
    .$returningId();
  batchIds.push(batch.id);

  const apps = await db
    .insert(studentApplications)
    .values(
      Array.from({ length: count }, (_, index) => ({
        applicationCode: `RUN-${fixtureTag}-${label}-${index}`,
        studentIdNumber: `${fixtureTag}${label}${index}`,
        firstName: `Test${index}`,
        middleName: null,
        lastName: "Print",
        suffix: null,
        address: "Integration test",
        gradeLevel: "Grade 10",
        trackStrand: null,
        emergencyContactName: "Test Contact",
        emergencyContactPhone: "0000000000",
        photoStorageKey: null,
        status: "approved" as const,
      })),
    )
    .$returningId();
  const applicationIds = apps.map(({ id }) => id);
  appIds.push(...applicationIds);

  const items = await db
    .insert(printBatchItems)
    .values(
      applicationIds.map((applicationId) => ({
        batchId: batch.id,
        applicationId,
        templateVersion: 1,
        cardSnapshot: null,
      })),
    )
    .$returningId();
  return { id: batch.id, itemIds: items.map(({ id }) => id) };
}

async function expireRun(batchId: number, runId: string) {
  const staleAt = new Date(Date.now() - 13 * 60 * 60 * 1000);
  await db
    .update(printBatchRuns)
    .set({ startedAt: staleAt })
    .where(and(eq(printBatchRuns.batchId, batchId), eq(printBatchRuns.runId, runId)));
  await db
    .update(printItemProgress)
    .set({ updatedAt: staleAt })
    .where(and(eq(printItemProgress.batchId, batchId), eq(printItemProgress.runId, runId)));
}

async function progressRows(batchId: number) {
  return db.select().from(printItemProgress).where(eq(printItemProgress.batchId, batchId));
}

before(async () => {
  const [admin] = await db
    .insert(adminUsers)
    .values({
      username: `print_run_${fixtureTag}`,
      passwordHash: "integration-test-only",
      fullName: "Print Run Integration",
      email: `print-run-${fixtureTag}@test.example`,
    })
    .$returningId();
  adminId = admin.id;
});

after(async () => {
  if (batchIds.length > 0) {
    await db.delete(printBatches).where(inArray(printBatches.id, batchIds));
  }
  if (appIds.length > 0) {
    await db.delete(studentApplications).where(inArray(studentApplications.id, appIds));
  }
  if (adminId > 0) {
    await db.delete(adminUsers).where(eq(adminUsers.id, adminId));
  }
  await pool.end();
});

test("stale, cross-batch, and competing print-run actions are fenced by persisted run identity", async () => {
  const first = await createBatch("A", 2);
  const second = await createBatch("B", 2);
  const concurrent = await createBatch("C", 2);
  const parallelStart = await createBatch("D", 2);

  const firstRunA = await startPrintRun(first.id, "all");
  assert.equal(firstRunA.ok, true);
  if (!firstRunA.ok) return;
  assert.match(firstRunA.runId, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
  assert.equal((await getPrintDetail(first.id))?.activeRunId, firstRunA.runId);
  const missingRunId = await finishPrintRun(first.id, "", "complete");
  assert.equal(missingRunId.ok, false);
  if (!missingRunId.ok) assert.equal(missingRunId.status, 409);
  const duplicateStart = await startPrintRun(first.id, "all");
  assert.equal(duplicateStart.ok, false);
  if (!duplicateStart.ok) assert.equal(duplicateStart.status, 409);
  await expireRun(first.id, firstRunA.runId);

  const firstRunB = await startPrintRun(first.id, "all");
  assert.equal(firstRunB.ok, true);
  if (!firstRunB.ok) return;
  assert.notEqual(firstRunB.runId, firstRunA.runId);
  assert.equal((await getPrintDetail(first.id))?.activeRunId, firstRunB.runId);

  const staleComplete = await finishPrintRun(first.id, firstRunA.runId, "complete");
  assert.equal(staleComplete.ok, false);
  if (!staleComplete.ok) assert.equal(staleComplete.status, 409);
  assert.deepEqual(
    (await progressRows(first.id)).map((row) => [row.state, row.runId]),
    first.itemIds.map(() => ["printing", firstRunB.runId]),
  );
  const completed = await finishPrintRun(first.id, firstRunB.runId, "complete");
  assert.deepEqual(completed, { ok: true, changed: first.itemIds.length });
  assert.equal((await getPrintDetail(first.id))?.activeRunId, null);
  assert.ok((await progressRows(first.id)).every((row) => row.state === "printed" && row.runId === null));

  const secondRunA = await startPrintRun(second.id, "all");
  assert.equal(secondRunA.ok, true);
  if (!secondRunA.ok) return;
  await expireRun(second.id, secondRunA.runId);
  const secondRunB = await startPrintRun(second.id, "all");
  assert.equal(secondRunB.ok, true);
  if (!secondRunB.ok) return;
  const staleCancel = await finishPrintRun(second.id, secondRunA.runId, "cancel");
  assert.equal(staleCancel.ok, false);
  if (!staleCancel.ok) assert.equal(staleCancel.status, 409);
  assert.equal((await getPrintDetail(second.id))?.activeRunId, secondRunB.runId);
  assert.ok((await progressRows(second.id)).every((row) => row.runId === secondRunB.runId));

  const concurrentRun = await startPrintRun(concurrent.id, "all");
  assert.equal(concurrentRun.ok, true);
  if (!concurrentRun.ok) return;
  const crossBatch = await finishPrintRun(second.id, concurrentRun.runId, "complete");
  assert.equal(crossBatch.ok, false);
  if (!crossBatch.ok) assert.equal(crossBatch.status, 409);
  assert.equal((await getPrintDetail(first.id))?.activeRunId, null);
  assert.equal((await getPrintDetail(second.id))?.activeRunId, secondRunB.runId);
  assert.equal((await getPrintDetail(concurrent.id))?.activeRunId, concurrentRun.runId);
  assert.ok((await progressRows(second.id)).every((row) => row.runId === secondRunB.runId));
  assert.ok((await progressRows(concurrent.id)).every((row) => row.runId === concurrentRun.runId));
  assert.deepEqual(await finishPrintRun(second.id, secondRunB.runId, "cancel"), {
    ok: true,
    changed: second.itemIds.length,
  });

  const [finished, cancelled] = await Promise.all([
    finishPrintRun(concurrent.id, concurrentRun.runId, "complete"),
    finishPrintRun(concurrent.id, concurrentRun.runId, "cancel"),
  ]);
  assert.equal(Number(finished.ok) + Number(cancelled.ok), 1);
  assert.equal((await getPrintDetail(concurrent.id))?.activeRunId, null);
  const concurrentRows = await progressRows(concurrent.id);
  if (finished.ok) {
    assert.equal(concurrentRows.length, concurrent.itemIds.length);
    assert.ok(concurrentRows.every((row) => row.state === "printed" && row.runId === null));
  } else {
    assert.deepEqual(concurrentRows, []);
  }

  const [startOne, startTwo] = await Promise.all([
    startPrintRun(parallelStart.id, "all"),
    startPrintRun(parallelStart.id, "all"),
  ]);
  assert.equal(Number(startOne.ok) + Number(startTwo.ok), 1);
  const acceptedRun = startOne.ok ? startOne : startTwo;
  assert.equal(acceptedRun.ok, true);
  if (!acceptedRun.ok) return;
  assert.equal((await getPrintDetail(parallelStart.id))?.activeRunId, acceptedRun.runId);
  assert.deepEqual(await finishPrintRun(parallelStart.id, acceptedRun.runId, "cancel"), {
    ok: true,
    changed: parallelStart.itemIds.length,
  });
});

test("stale partial runs preserve printed cards and do not confirm failed or unselected sets", async () => {
  const partial = await createBatch("PARTIAL", 19);
  const firstSet = await startPrintRun(partial.id, 1);
  assert.equal(firstSet.ok, true);
  if (!firstSet.ok) return;
  assert.deepEqual(await finishPrintRun(partial.id, firstSet.runId, "complete"), {
    ok: true,
    changed: 9,
  });

  const staleSet = await startPrintRun(partial.id, 2);
  assert.equal(staleSet.ok, true);
  if (!staleSet.ok) return;
  await expireRun(partial.id, staleSet.runId);
  const replacement = await startPrintRun(partial.id, 3);
  assert.equal(replacement.ok, true);
  if (!replacement.ok) return;
  const oldCompletion = await finishPrintRun(partial.id, staleSet.runId, "complete");
  assert.equal(oldCompletion.ok, false);
  if (!oldCompletion.ok) assert.equal(oldCompletion.status, 409);

  const replacementRows = await progressRows(partial.id);
  assert.equal(replacementRows.filter((row) => row.state === "printed").length, 9);
  assert.ok(
    replacementRows
      .filter((row) => row.state === "printing")
      .every((row) => row.runId === replacement.runId),
  );
  assert.deepEqual(await finishPrintRun(partial.id, replacement.runId, "complete", [3]), {
    ok: true,
    changed: 0,
  });

  const detail = await getPrintDetail(partial.id);
  assert.equal(detail?.printed, 9);
  assert.equal(detail?.queued, 10);
  assert.equal(detail?.activeRunId, null);
  assert.equal(detail?.items.filter((item) => item.state === "printed").length, 9);
  assert.equal(detail?.items.filter((item) => item.state === "queued").length, 10);
});

test("allCardsPrinted reads transaction-visible progress through its supplied executor", async () => {
  const batch = await createBatch("TX-COUNT", 2);
  await ensurePrintProgressTables();

  await db.transaction(async (tx) => {
    assert.equal(await allCardsPrinted(batch.id, batch.itemIds.length, tx), false);
    await tx.insert(printItemProgress).values({
      batchItemId: batch.itemIds[0],
      batchId: batch.id,
      runId: null,
      state: "printed",
      updatedAt: new Date(),
    });
    assert.equal(await allCardsPrinted(batch.id, batch.itemIds.length, tx), false);
    await tx.insert(printItemProgress).values({
      batchItemId: batch.itemIds[1],
      batchId: batch.id,
      runId: null,
      state: "printed",
      updatedAt: new Date(),
    });

    assert.equal(await allCardsPrinted(batch.id, batch.itemIds.length, tx), true);
    assert.equal(await allCardsPrinted(batch.id, batch.itemIds.length, db), false);
  });

  assert.equal(await allCardsPrinted(batch.id, batch.itemIds.length, db), true);
});

test("print progress enforces matching batch/item references and cascades item deletion", async () => {
  const first = await createBatch("FK-A", 1);
  const second = await createBatch("FK-B", 1);
  const updatedAt = new Date();

  await db.insert(printItemProgress).values({
    batchItemId: first.itemIds[0],
    batchId: first.id,
    runId: null,
    state: "printed",
    updatedAt,
  });
  await assert.rejects(
    () => db.insert(printItemProgress).values({
      batchItemId: second.itemIds[0],
      batchId: first.id,
      runId: null,
      state: "printed",
      updatedAt,
    }),
  );
  await assert.rejects(
    () => db.insert(printItemProgress).values({
      batchItemId: 2147483647,
      batchId: first.id,
      runId: null,
      state: "printed",
      updatedAt,
    }),
  );

  await db.delete(printBatchItems).where(eq(printBatchItems.id, first.itemIds[0]));
  assert.deepEqual(await progressRows(first.id), []);
});
