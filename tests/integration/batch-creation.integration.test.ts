import assert from "node:assert/strict";
import test from "node:test";
import { and, eq, inArray } from "drizzle-orm";
import {
  academicTerms,
  adminUsers,
  auditLogs,
  idTemplateConfig,
  printBatchItems,
  printBatches,
  studentApplications,
  studentTermValidations,
} from "@/db/schema";
import { db, pool } from "@/db";
import { createBatch } from "@/app/api/admin/batches/route";
import { computePreviewRevision } from "@/lib/preview-revision";
import { normalizeTemplateSnapshot, templateSnapshot } from "@/lib/template";
import type { IssuanceAcademicProfile } from "@/lib/issuance-profile";
import type { CardValidationSnapshot } from "@/db/schema";

/* ========================================================================
   Safety guard: refuse to run unless the validated test database URL was
   provided before any module importing @/db was evaluated.

   The runner (scripts/run-batch-integration.mjs) sets DATABASE_URL and
   TEST_DATABASE_URL in the child process environment BEFORE this module is
   evaluated, so @/db connects to the isolated test database at module
   initialization time. This guard is defense-in-depth: it verifies the
   effective environment and never overrides DATABASE_URL after import.
   ======================================================================== */

const testUrl = process.env.TEST_DATABASE_URL;
const effectiveDbUrl = process.env.DATABASE_URL;

if (!testUrl) {
  throw new Error(
    "TEST_DATABASE_URL is required. Set it to a local MySQL test database (name must end in '_test').",
  );
}

if (effectiveDbUrl !== testUrl) {
  throw new Error("DATABASE_URL must equal TEST_DATABASE_URL before any @/db-dependent module is imported.");
}

const parsedUrl = new URL(testUrl);

if (parsedUrl.protocol !== "mysql:") {
  throw new Error(`TEST_DATABASE_URL must use the mysql: protocol (got ${parsedUrl.protocol}).`);
}

// Normalize the hostname before comparison: the WHATWG URL parser returns an
// IPv6 loopback literal in bracketed form ([::1]). Strip the brackets so ::1
// is accepted as loopback, matching what mysql2 expects.
function normalizeHost(hostname: string): string {
  const h = String(hostname).toLowerCase();
  if (h.startsWith("[") && h.endsWith("]")) {
    return h.slice(1, -1);
  }
  return h;
}

const dbHost = normalizeHost(parsedUrl.hostname);
const ALLOWED_HOSTS = ["localhost", "127.0.0.1", "::1"];
if (!ALLOWED_HOSTS.includes(dbHost)) {
  throw new Error(`Refusing to use non-localhost database host: ${dbHost}`);
}

const dbName = decodeURIComponent(parsedUrl.pathname.slice(1));
if (!dbName || !dbName.endsWith("_test")) {
  throw new Error(`Refusing to use non-test database: ${dbName}`);
}

// Confirm DATABASE_URL and TEST_DATABASE_URL resolve to the same database target.
const effectiveParsed = new URL(effectiveDbUrl);
const effectiveDbName = decodeURIComponent(effectiveParsed.pathname.slice(1));
if (
  effectiveParsed.hostname.toLowerCase() !== dbHost ||
  effectiveDbName !== dbName ||
  effectiveParsed.protocol !== parsedUrl.protocol
) {
  throw new Error("DATABASE_URL and TEST_DATABASE_URL do not point to the same database target.");
}

/* ========================================================================
   Module-level test state (persists across tests in this file)
   ======================================================================== */

let adminId = 0;
let templateVersion = 1;
let app1Id = 0;
let app2Id = 0;
let app3Id = 0;
let app4Id = 0;
let app1Code = "";
let app2Code = "";
let app3Code = "";
let app4Code = "";

// Academic term IDs captured from the database at fixture-insert time. The
// suite never hardcodes primary keys, so it stays repeatable across runs
// against a database whose auto-increment counters were not reset.
let firstSemester2627Id = 0;
let secondSemester2627Id = 0;
let firstSemester2728Id = 0;

const revisions = new Map<number, string>();
const profiles = new Map<number, IssuanceAcademicProfile>();

function makeProfile(gradeLevel: string, trackStrand: string | null = null): IssuanceAcademicProfile {
  return { gradeLevel, trackStrand };
}

async function countRows(table: any): Promise<number> {
  const rows = await db.select().from(table);
  return rows.length;
}

async function countAuditBatchCreated(): Promise<number> {
  const rows = await db
    .select()
    .from(auditLogs)
    .where(eq(auditLogs.action, "batch.created"));
  return rows.length;
}

// Extract the underlying MySQL error from a rejection, unwrapping any
// transaction / driver wrapper or nested `cause` so the injected trigger can
// be identified precisely rather than accepting an arbitrary rejection.
function extractMysqlError(err: unknown): {
  code?: string;
  errno?: number;
  sqlState?: string;
  message?: string;
  sqlMessage?: string;
} {
  const candidates: unknown[] = [err];
  const seen = new Set<unknown>();
  let mysqlLike:
    | { code?: string; errno?: number; sqlState?: string; message?: string; sqlMessage?: string }
    | null = null;
  let fallback:
    | { code?: string; errno?: number; sqlState?: string; message?: string; sqlMessage?: string }
    | null = null;
  let i = 0;
  while (i < candidates.length) {
    const cur = candidates[i++];
    if (cur === null || cur === undefined || seen.has(cur)) continue;
    seen.add(cur);
    const c = cur as {
      code?: string;
      errno?: number;
      sqlState?: string;
      message?: string;
      sqlMessage?: string;
      cause?: unknown;
    };
    const hasMysqlMarker = Boolean(c.code || c.errno !== undefined || c.sqlState);
    if (hasMysqlMarker && !mysqlLike) mysqlLike = c;
    else if (!fallback && (c.message || c.sqlMessage)) fallback = c;
    if (c.cause) candidates.push(c.cause);
  }
  return mysqlLike ?? fallback ?? {};
}

async function computeExpectedRevision(
  applicationId: number,
  profile: IssuanceAcademicProfile,
): Promise<string> {
  const [app] = await db
    .select()
    .from(studentApplications)
    .where(eq(studentApplications.id, applicationId))
    .limit(1);
  if (!app) throw new Error(`Application ${applicationId} not found`);

  const validations = await db
    .select({
      academicTermId: studentTermValidations.academicTermId,
      schoolYear: academicTerms.schoolYear,
      semester: academicTerms.semester,
      status: studentTermValidations.status,
      source: studentTermValidations.source,
      physicalValidatedOn: studentTermValidations.physicalValidatedOn,
      gradeLevelAtValidation: studentTermValidations.gradeLevelAtValidation,
      trackStrandAtValidation: studentTermValidations.trackStrandAtValidation,
    })
    .from(studentTermValidations)
    .innerJoin(academicTerms, eq(academicTerms.id, studentTermValidations.academicTermId))
    .where(eq(studentTermValidations.studentApplicationId, applicationId));

  const [templateRow] = await db.select().from(idTemplateConfig).limit(1);
  const normalizedTemplate = normalizeTemplateSnapshot(templateSnapshot(templateRow!));

  return computePreviewRevision({
    applicationId: app.id,
    applicationCode: app.applicationCode,
    studentIdNumber: app.studentIdNumber,
    firstName: app.firstName,
    middleName: app.middleName,
    lastName: app.lastName,
    suffix: app.suffix,
    emergencyContactName: app.emergencyContactName,
    emergencyContactPhone: app.emergencyContactPhone,
    address: app.address,
    studentSignatureDataUrl: app.studentSignatureDataUrl,
    photoStorageKey: app.photoStorageKey,
    validations: validations.map((v) => ({
      academicTermId: v.academicTermId,
      schoolYear: v.schoolYear,
      semester: v.semester,
      status: v.status,
      source: v.source,
      physicalValidatedOn: v.physicalValidatedOn,
      gradeLevelAtValidation: v.gradeLevelAtValidation,
      trackStrandAtValidation: v.trackStrandAtValidation,
    })),
    template: { ...normalizedTemplate, version: templateRow!.version },
    profile,
  });
}

/* ========================================================================
   Setup
   ======================================================================== */

test("setup: create isolated test fixtures", async () => {
  try {
    // Clean slate. Rows are deleted (not the database dropped) so the suite is
    // repeatable against the same test database across runs.
    await db.delete(printBatchItems);
    await db.delete(printBatches);
    await db.delete(auditLogs);
    await db.delete(studentTermValidations);
    await db.delete(studentApplications);
    await db.delete(idTemplateConfig);
    await db.delete(adminUsers);
    await db.delete(academicTerms);

    // Create admin user
    const adminResult = await db
      .insert(adminUsers)
      .values({
        username: "integration_admin",
        fullName: "Integration Test Admin",
        email: "integration_admin@test.example",
        passwordHash: "scrypt$16384$8$1$" + Buffer.from("test").toString("base64"),
        isActive: true,
      })
      .$returningId();
    adminId = adminResult[0].id;

    // Create ID template config (version 1)
    const templateResult = await db
      .insert(idTemplateConfig)
      .values({
        version: 1,
        schoolYear: "2026-2027",
        orientation: "portrait",
        showTrackStrand: true,
        showEmergencyContact: true,
        signatoryName: "Test Principal",
        signatoryTitle: "School Principal",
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
      })
      .$returningId();
    templateVersion = 1;

    // Create academic terms and capture the IDs the database actually assigns.
    const termResult = await db
      .insert(academicTerms)
      .values([
        { schoolYear: "2026-2027", semester: "first", status: "open", createdByAdminId: adminId },
        { schoolYear: "2026-2027", semester: "second", status: "open", createdByAdminId: adminId },
        { schoolYear: "2027-2028", semester: "first", status: "open", createdByAdminId: adminId },
      ])
      .$returningId();
    [firstSemester2627Id, secondSemester2627Id, firstSemester2728Id] = termResult.map((t) => t.id);

    // Create approved student applications
    const apps = await db
      .insert(studentApplications)
      .values([
        {
          applicationCode: "SJAA-26-INT001",
          studentIdNumber: "20260001",
          firstName: "Alice",
          middleName: "Marie",
          lastName: "Tester",
          suffix: null,
          gradeLevel: "Grade 10",
          trackStrand: null,
          emergencyContactName: "Parent Alice",
          emergencyContactPhone: "09170000001",
          address: "123 Test St, Manila",
          studentSignatureDataUrl: null,
          photoStorageKey: "photos/int001.webp",
          status: "approved",
          approvedAt: new Date("2026-09-01T08:00:00.000Z"),
        },
        {
          applicationCode: "SJAA-26-INT002",
          studentIdNumber: "20260002",
          firstName: "Bob",
          middleName: null,
          lastName: "Reviewer",
          suffix: "Jr",
          gradeLevel: "Grade 11",
          trackStrand: "STEM",
          emergencyContactName: "Parent Bob",
          emergencyContactPhone: "09170000002",
          address: "456 Test St, Cebu",
          studentSignatureDataUrl: null,
          photoStorageKey: "photos/int002.webp",
          status: "approved",
          approvedAt: new Date("2026-09-01T08:00:00.000Z"),
        },
        {
          applicationCode: "SJAA-26-INT003",
          studentIdNumber: "20260003",
          firstName: "Carol",
          middleName: "Lee",
          lastName: "Pending",
          suffix: null,
          gradeLevel: "Grade 10",
          trackStrand: null,
          emergencyContactName: "Parent Carol",
          emergencyContactPhone: "09170000003",
          address: "789 Test St, Davao",
          studentSignatureDataUrl: null,
          photoStorageKey: null,
          status: "pending",
          approvedAt: null,
        },
        {
          applicationCode: "SJAA-26-INT004",
          studentIdNumber: "20260004",
          firstName: "Dan",
          middleName: null,
          lastName: "Deleted",
          suffix: null,
          gradeLevel: "Grade 10",
          trackStrand: null,
          emergencyContactName: "Parent Dan",
          emergencyContactPhone: "09170000004",
          address: "101 Test St, Quezon City",
          studentSignatureDataUrl: null,
          photoStorageKey: null,
          status: "approved",
          approvedAt: new Date("2026-09-01T08:00:00.000Z"),
          deletedAt: new Date("2026-10-01T08:00:00.000Z"),
        },
      ])
      .$returningId();

    [app1Id, app2Id, app3Id, app4Id] = apps.map((a) => a.id);

    const appRows = await db
      .select({ id: studentApplications.id, applicationCode: studentApplications.applicationCode })
      .from(studentApplications)
      .where(inArray(studentApplications.id, [app1Id, app2Id, app3Id, app4Id]));
    const codeById = new Map(appRows.map((r) => [r.id, r.applicationCode]));
    app1Code = codeById.get(app1Id)!;
    app2Code = codeById.get(app2Id)!;
    app3Code = codeById.get(app3Id)!;
    app4Code = codeById.get(app4Id)!;

    // Create validation records for app1 (Grade 10 JHS - 2 years of history)
    await db.insert(studentTermValidations).values([
      {
        studentApplicationId: app1Id,
        academicTermId: firstSemester2627Id,
        status: "validated",
        gradeLevelAtValidation: "Grade 9",
        trackStrandAtValidation: null,
        validatedAt: new Date("2026-01-15T08:00:00.000Z"),
        validatedByAdminId: adminId,
        source: "digital",
        physicalValidatedOn: null,
      },
      {
        studentApplicationId: app1Id,
        academicTermId: secondSemester2627Id,
        status: "validated",
        gradeLevelAtValidation: "Grade 9",
        trackStrandAtValidation: null,
        validatedAt: new Date("2026-06-15T08:00:00.000Z"),
        validatedByAdminId: adminId,
        source: "digital",
        physicalValidatedOn: null,
      },
    ]);

    // Create validation records for app2 (Grade 11 SHS - 2 years of history)
    await db.insert(studentTermValidations).values([
      {
        studentApplicationId: app2Id,
        academicTermId: firstSemester2627Id,
        status: "validated",
        gradeLevelAtValidation: "Grade 10",
        trackStrandAtValidation: "STEM",
        validatedAt: new Date("2026-01-15T08:00:00.000Z"),
        validatedByAdminId: adminId,
        source: "digital",
        physicalValidatedOn: null,
      },
      {
        studentApplicationId: app2Id,
        academicTermId: secondSemester2627Id,
        status: "not_enrolled",
        gradeLevelAtValidation: "Grade 10",
        trackStrandAtValidation: "STEM",
        validatedAt: null,
        validatedByAdminId: null,
        reason: "Not enrolled in second semester.",
        source: "digital",
        physicalValidatedOn: null,
      },
    ]);

    // Compute expected revisions for the approved apps
    revisions.set(app1Id, await computeExpectedRevision(app1Id, makeProfile("Grade 10", null)));
    revisions.set(app2Id, await computeExpectedRevision(app2Id, makeProfile("Grade 11", "STEM")));

    profiles.set(app1Id, makeProfile("Grade 10", null));
    profiles.set(app2Id, makeProfile("Grade 11", "STEM"));
  } catch (err) {
    console.error("SETUP FAILED:", err instanceof Error ? err.message : err);
    console.error("Stack:", err instanceof Error ? err.stack : "");
    throw err;
  }
});

/* ========================================================================
   A. Missing preview revision
   ======================================================================== */

test("A: missing preview revision key -> 409 preview_stale, no batch, no items, no audit", async () => {
  const beforeBatches = await countRows(printBatches);
  const beforeItems = await countRows(printBatchItems);
  const beforeAudit = await countAuditBatchCreated();

  // createBatch receives a Map missing app2's revision; undefined !== expectedRevision => stale
  const result = await createBatch(
    [app1Id, app2Id],
    profiles,
    new Map([[app1Id, revisions.get(app1Id)!]]), // app2 revision missing
    templateVersion,
    adminId,
    "127.0.0.1",
  );

  assert.ok("error" in result, "Expected error result");
  assert.equal(result.code, "preview_stale");
  assert.ok(result.staleApplicationCodes && result.staleApplicationCodes.includes(app2Code));

  const afterBatches = await countRows(printBatches);
  const afterItems = await countRows(printBatchItems);
  const afterAudit = await countAuditBatchCreated();

  assert.equal(afterBatches, beforeBatches, "No batch row should be inserted");
  assert.equal(afterItems, beforeItems, "No batch-item rows should be inserted");
  assert.equal(afterAudit, beforeAudit, "No audit entry should be inserted");
});

test("A: empty revision string -> 409 preview_stale, no batch", async () => {
  const beforeBatches = await countRows(printBatches);

  const result = await createBatch(
    [app1Id],
    profiles,
    new Map([[app1Id, ""]]),
    templateVersion,
    adminId,
    "127.0.0.1",
  );

  assert.ok("error" in result);
  assert.equal(result.code, "preview_stale");

  const afterBatches = await countRows(printBatches);
  assert.equal(afterBatches, beforeBatches);
});

/* ========================================================================
   B. Stale preview revision
   ======================================================================== */

test("B: stale validation status -> 409 preview_stale, no batch, no items, no audit", async () => {
  const beforeBatches = await countRows(printBatches);
  const beforeItems = await countRows(printBatchItems);
  const beforeAudit = await countAuditBatchCreated();

  // Capture the original validation state so it can be restored exactly.
  const [origValidation] = await db
    .select({
      status: studentTermValidations.status,
      validatedAt: studentTermValidations.validatedAt,
      validatedByAdminId: studentTermValidations.validatedByAdminId,
      reason: studentTermValidations.reason,
    })
    .from(studentTermValidations)
    .where(
      and(
        eq(studentTermValidations.studentApplicationId, app1Id),
        eq(studentTermValidations.academicTermId, firstSemester2627Id),
      ),
    );

  try {
    // Change app1's validation status after preview revision was computed.
    await db
      .update(studentTermValidations)
      .set({ status: "revoked", validatedAt: null, validatedByAdminId: null, reason: "Revoked after preview." })
      .where(
        and(
          eq(studentTermValidations.studentApplicationId, app1Id),
          eq(studentTermValidations.academicTermId, firstSemester2627Id),
        ),
      );

    const result = await createBatch(
      [app1Id, app2Id],
      profiles,
      revisions, // app1's revision is now stale
      templateVersion,
      adminId,
      "127.0.0.1",
    );

    assert.ok("error" in result, "Expected error result");
    assert.equal(result.code, "preview_stale");
    assert.ok(result.staleApplicationCodes && result.staleApplicationCodes.includes(app1Code));

    const afterBatches = await countRows(printBatches);
    const afterItems = await countRows(printBatchItems);
    const afterAudit = await countAuditBatchCreated();

    assert.equal(afterBatches, beforeBatches, "No batch row should be inserted");
    assert.equal(afterItems, beforeItems, "No batch-item rows should be inserted");
    assert.equal(afterAudit, beforeAudit, "No audit entry should be inserted");
  } finally {
    // Restore the original validation state exactly (status, timestamp, admin,
    // reason), not assumed hardcoded values.
    if (origValidation) {
      await db
        .update(studentTermValidations)
        .set({
          status: origValidation.status,
          validatedAt: origValidation.validatedAt,
          validatedByAdminId: origValidation.validatedByAdminId,
          reason: origValidation.reason,
        })
        .where(
          and(
            eq(studentTermValidations.studentApplicationId, app1Id),
            eq(studentTermValidations.academicTermId, firstSemester2627Id),
          ),
        );
    }
  }
});

test("B: stale address change -> 409 preview_stale, no batch", async () => {
  const beforeBatches = await countRows(printBatches);

  // Capture the exact original address from the database so restoration does
  // not depend on a hardcoded value.
  const [app1Before] = await db
    .select({ address: studentApplications.address })
    .from(studentApplications)
    .where(eq(studentApplications.id, app1Id));
  const originalAddress = app1Before!.address;

  try {
    // Change app1's address after preview revision was computed.
    await db
      .update(studentApplications)
      .set({ address: "999 Changed St, Manila" })
      .where(eq(studentApplications.id, app1Id));

    const result = await createBatch(
      [app1Id],
      profiles,
      revisions,
      templateVersion,
      adminId,
      "127.0.0.1",
    );

    assert.ok("error" in result);
    assert.equal(result.code, "preview_stale");
    assert.ok(result.staleApplicationCodes && result.staleApplicationCodes.includes(app1Code));

    const afterBatches = await countRows(printBatches);
    assert.equal(afterBatches, beforeBatches);
  } finally {
    // Restore the exact original address even if an assertion or database operation fails.
    await db
      .update(studentApplications)
      .set({ address: originalAddress })
      .where(eq(studentApplications.id, app1Id));
  }
});

/* ========================================================================
   C. Template version mismatch
   ======================================================================== */

test("C: template version mismatch -> 409 template_version_mismatch, no batch", async () => {
  const beforeBatches = await countRows(printBatches);
  const beforeItems = await countRows(printBatchItems);
  const beforeAudit = await countAuditBatchCreated();

  // Capture the original template version so restoration does not depend on a
  // hardcoded value.
  const [templateRowBefore] = await db.select().from(idTemplateConfig).limit(1);
  const originalTemplateVersion = templateRowBefore!.version;

  try {
    // Bump the template version after preview revisions were computed.
    await db.update(idTemplateConfig).set({ version: 2 });

    const result = await createBatch(
      [app1Id, app2Id],
      profiles,
      revisions,
      1, // expected version is stale
      adminId,
      "127.0.0.1",
    );

    assert.ok("error" in result, "Expected error result");
    assert.equal(result.code, "template_version_mismatch");

    const afterBatches = await countRows(printBatches);
    const afterItems = await countRows(printBatchItems);
    const afterAudit = await countAuditBatchCreated();

    assert.equal(afterBatches, beforeBatches, "No batch row should be inserted");
    assert.equal(afterItems, beforeItems, "No batch-item rows should be inserted");
    assert.equal(afterAudit, beforeAudit, "No audit entry should be inserted");
  } finally {
    // Restore the original template version even if an assertion or database operation fails.
    await db.update(idTemplateConfig).set({ version: originalTemplateVersion });
  }
});

/* ========================================================================
   D. Successful batch creation with current revisions
   ======================================================================== */

test("D: successful batch creation -> 201, batch row, 2 items, audit entry", async () => {
  const beforeBatches = await countRows(printBatches);
  const beforeItems = await countRows(printBatchItems);
  const beforeAudit = await countAuditBatchCreated();

  const result = await createBatch(
    [app1Id, app2Id],
    profiles,
    revisions,
    templateVersion,
    adminId,
    "127.0.0.1",
  );

  assert.ok("batchId" in result, "Expected success result");
  const batchId = result.batchId!;

  // Verify batch row
  const batches = await db.select().from(printBatches).where(eq(printBatches.id, batchId));
  assert.equal(batches.length, 1);
  assert.equal(batches[0].cardCount, 2);
  assert.equal(batches[0].templateVersion, templateVersion);
  assert.equal(batches[0].createdByAdminId, adminId);
  assert.equal(batches[0].printedAt, null);

  // Verify batch items
  const items = await db
    .select()
    .from(printBatchItems)
    .where(eq(printBatchItems.batchId, batchId));
  assert.equal(items.length, 2);

  const app1Item = items.find((i) => i.applicationId === app1Id);
  const app2Item = items.find((i) => i.applicationId === app2Id);
  assert.ok(app1Item, "App1 batch item should exist");
  assert.ok(app2Item, "App2 batch item should exist");

  // Verify card snapshots
  const app1Raw = app1Item!.cardSnapshot as any;
  const app2Raw = app2Item!.cardSnapshot as any;
  const app1Snapshot = typeof app1Raw === "string" ? JSON.parse(app1Raw) : app1Raw;
  const app2Snapshot = typeof app2Raw === "string" ? JSON.parse(app2Raw) : app2Raw;
  assert.equal(app1Snapshot.version, 1);
  assert.equal(app1Snapshot.cardData.controlNo, "SJAA-26-INT001");
  assert.equal(app1Snapshot.cardData.studentIdNumber, "20260001");
  assert.equal(app2Snapshot.cardData.controlNo, "SJAA-26-INT002");
  assert.equal(app2Snapshot.cardData.studentIdNumber, "20260002");
  assert.equal(app2Snapshot.cardData.gradeLevel, "Grade 11");
  assert.equal(app2Snapshot.cardData.trackStrand, "STEM");
  assert.equal(app1Snapshot.academicProfileConfirmation.gradeLevel, "Grade 10");
  assert.equal(app1Snapshot.academicProfileConfirmation.trackStrand, null);
  assert.equal(app2Snapshot.academicProfileConfirmation.gradeLevel, "Grade 11");
  assert.equal(app2Snapshot.academicProfileConfirmation.trackStrand, "STEM");

  // Verify validations in snapshot
  assert.equal(app1Snapshot.validations.length, 2); // JHS: 2 validated semesters
  assert.equal(app2Snapshot.validations.length, 2); // SHS: first validated, second not_enrolled

  // Verify audit entry
  const auditEntries = await db
    .select()
    .from(auditLogs)
    .where(eq(auditLogs.action, "batch.created"));
  assert.equal(auditEntries.length, beforeAudit + 1);
  assert.equal(auditEntries[auditEntries.length - 1].entityType, "print_batch");
  assert.equal(auditEntries[auditEntries.length - 1].entityId, String(batchId));

  const afterBatches = await countRows(printBatches);
  const afterItems = await countRows(printBatchItems);
  assert.equal(afterBatches, beforeBatches + 1);
  assert.equal(afterItems, beforeItems + 2);

  // Verify applications were not modified
  const app1After = await db
    .select()
    .from(studentApplications)
    .where(eq(studentApplications.id, app1Id));
  assert.equal(app1After[0].status, "approved");
  assert.equal(app1After[0].printedAt, null);
});

/* ========================================================================
   H. Already-batched application (9A)
   ======================================================================== */

test("H: already-batched application -> 409 already_printed, no new batch/items/audit", async () => {
  // app1 was successfully included in a batch by test D, which runs earlier.
  const beforeBatches = await countRows(printBatches);
  const beforeItems = await countRows(printBatchItems);
  const beforeAudit = await countAuditBatchCreated();

  const result = await createBatch(
    [app1Id],
    profiles,
    new Map([[app1Id, revisions.get(app1Id)!]]),
    templateVersion,
    adminId,
    "127.0.0.1",
  );

  assert.ok("error" in result, "Expected conflict result");
  assert.equal(result.code, "already_printed");

  const afterBatches = await countRows(printBatches);
  const afterItems = await countRows(printBatchItems);
  const afterAudit = await countAuditBatchCreated();

  assert.equal(afterBatches, beforeBatches, "No additional batch row should be inserted");
  assert.equal(afterItems, beforeItems, "No additional batch-item row should be inserted");
  assert.equal(afterAudit, beforeAudit, "No additional batch.created audit entry should be inserted");
});

/* ========================================================================
   E. Missing semester validations
   ======================================================================== */

test("E: application with no validations -> batch creation succeeds, empty validations array", async () => {
  // Track fixture IDs so cleanup can run even if setup fails partway through.
  let noValAppId: number | null = null;
  let noValBatchId: number | null = null;
  let originalError: unknown = null;

  try {
    // Create an approved application with zero validation records.
    const [noValApp] = await db
      .insert(studentApplications)
      .values({
        applicationCode: "SJAA-26-NOVAL01",
        studentIdNumber: "20260005",
        firstName: "Eve",
        middleName: null,
        lastName: "NoValidations",
        suffix: null,
        gradeLevel: "Grade 10",
        trackStrand: null,
        emergencyContactName: "Parent Eve",
        emergencyContactPhone: "09170000005",
        address: "555 NoVal St, Manila",
        studentSignatureDataUrl: null,
        photoStorageKey: null,
        status: "approved",
        approvedAt: new Date("2026-09-01T08:00:00.000Z"),
      })
      .$returningId();
    noValAppId = noValApp.id;

    const profile = makeProfile("Grade 10", null);
    const revision = await computeExpectedRevision(noValApp.id, profile);

    const beforeBatches = await countRows(printBatches);
    const beforeAudit = await countAuditBatchCreated();

    const result = await createBatch(
      [noValApp.id],
      new Map([[noValApp.id, profile]]),
      new Map([[noValApp.id, revision]]),
      templateVersion,
      adminId,
      "127.0.0.1",
    );

    assert.ok("batchId" in result, "Expected success result");
    noValBatchId = result.batchId ?? null;

    const item = await db
      .select()
      .from(printBatchItems)
      .where(eq(printBatchItems.applicationId, noValApp.id));
    assert.equal(item.length, 1);

    const rawSnapshot = item[0].cardSnapshot as any;
    const snapshot = typeof rawSnapshot === "string" ? JSON.parse(rawSnapshot) : rawSnapshot;
    assert.equal(snapshot.validations.length, 0, "Validations array should be empty");
    assert.equal(snapshot.cardData.controlNo, "SJAA-26-NOVAL01");

    const afterBatches = await countRows(printBatches);
    const afterAudit = await countAuditBatchCreated();
    assert.equal(afterBatches, beforeBatches + 1);
    assert.equal(afterAudit, beforeAudit + 1);
  } catch (err) {
    originalError = err;
    throw err;
  } finally {
    // Targeted cleanup: only the batch created by this test, its items, its
    // audit entry, and the application. Never delete batches belonging to
    // other tests. Cleanup errors do not conceal the original test failure.
    let cleanupError: unknown = null;
    try {
      if (noValBatchId !== null) {
        await db.delete(printBatchItems).where(eq(printBatchItems.batchId, noValBatchId));
        await db.delete(printBatches).where(eq(printBatches.id, noValBatchId));
        await db
          .delete(auditLogs)
          .where(and(eq(auditLogs.action, "batch.created"), eq(auditLogs.entityId, String(noValBatchId))));
      }
    } catch (err) {
      cleanupError = err;
    }
    if (noValAppId !== null) {
      try {
        await db.delete(studentTermValidations).where(eq(studentTermValidations.studentApplicationId, noValAppId));
        await db.delete(studentApplications).where(eq(studentApplications.id, noValAppId));
      } catch (err) {
        if (cleanupError === null) {
          cleanupError = err;
        } else {
          cleanupError = new Error(
            `Cleanup failed: ${(cleanupError as Error)?.message}; also: ${(err as Error)?.message}`,
          );
        }
      }
    }

    if (originalError !== null) {
      if (cleanupError !== null) {
        throw new Error(
          `Original test failure: ${(originalError as Error)?.message}; cleanup also failed: ${(cleanupError as Error)?.message}`,
        );
      }
      throw originalError;
    }
    if (cleanupError !== null) {
      throw cleanupError;
    }
  }
});

/* ========================================================================
   F. Non-approved and already-batched applications
   ======================================================================== */

test("F: pending application -> 409 not_approved, no batch", async () => {
  const beforeBatches = await countRows(printBatches);

  const result = await createBatch(
    [app3Id], // pending application
    new Map([[app3Id, makeProfile("Grade 10", null)]]),
    new Map([[app3Id, "fake-revision"]]),
    templateVersion,
    adminId,
    "127.0.0.1",
  );

  assert.ok("error" in result);
  assert.equal(result.code, "not_approved");

  const afterBatches = await countRows(printBatches);
  assert.equal(afterBatches, beforeBatches);
});

test("F: deleted/missing application -> 409 records_missing, no batch", async () => {
  const beforeBatches = await countRows(printBatches);

  const result = await createBatch(
    [app4Id, 999999], // deleted application + nonexistent ID
    new Map([
      [app4Id, makeProfile("Grade 10", null)],
      [999999, makeProfile("Grade 10", null)],
    ]),
    new Map([
      [app4Id, "fake-revision"],
      [999999, "fake-revision"],
    ]),
    templateVersion,
    adminId,
    "127.0.0.1",
  );

  assert.ok("error" in result);
  assert.equal(result.code, "records_missing");

  const afterBatches = await countRows(printBatches);
  assert.equal(afterBatches, beforeBatches);
});

/* ========================================================================
   G. Transaction atomicity: rejected requests leave DB unchanged
   ========================================================================

   Uses dedicated unbatched fixtures so the test never depends on deleting
   existing batch records created by test D. One fixture's validation data is
   changed after its preview revision is generated; the other is unaffected.
   Together they demonstrate that one stale student prevents an entire
   two-student batch from being created.
   ======================================================================== */

test("G: stale revision leaves no partial batch or audit", async () => {
  // Dedicated unbatched fixtures for the atomicity scenario.
  let gaApp1Id: number | null = null;
  let gaApp2Id: number | null = null;
  let gaApp1Code = "";
  let gaApp2Code = "";
  let gaOriginalValidation: {
    status: string;
    validatedAt: Date | null;
    validatedByAdminId: number | null;
    reason: string | null;
  } | null = null;

  try {
    // Create two dedicated approved applications with current preview revisions.
    const gaApps = await db
      .insert(studentApplications)
      .values([
        {
          applicationCode: "SJAA-26-GA001",
          studentIdNumber: "20260021",
          firstName: "Atomic",
          middleName: null,
          lastName: "One",
          suffix: null,
          gradeLevel: "Grade 10",
          trackStrand: null,
          emergencyContactName: "Parent Atomic",
          emergencyContactPhone: "0917000021",
          address: "21 Atomic St, Manila",
          studentSignatureDataUrl: null,
          photoStorageKey: null,
          status: "approved",
          approvedAt: new Date("2026-09-01T08:00:00.000Z"),
        },
        {
          applicationCode: "SJAA-26-GA002",
          studentIdNumber: "20260022",
          firstName: "Atomic",
          middleName: null,
          lastName: "Two",
          suffix: null,
          gradeLevel: "Grade 10",
          trackStrand: null,
          emergencyContactName: "Parent Atomic",
          emergencyContactPhone: "0917000022",
          address: "22 Atomic St, Manila",
          studentSignatureDataUrl: null,
          photoStorageKey: null,
          status: "approved",
          approvedAt: new Date("2026-09-01T08:00:00.000Z"),
        },
      ])
      .$returningId();

    [gaApp1Id, gaApp2Id] = gaApps.map((a) => a.id);

    const gaCodeRows = await db
      .select({ id: studentApplications.id, applicationCode: studentApplications.applicationCode })
      .from(studentApplications)
      .where(inArray(studentApplications.id, [gaApp1Id!, gaApp2Id!]));
    const gaCodeById = new Map(gaCodeRows.map((r) => [r.id, r.applicationCode]));
    gaApp1Code = gaCodeById.get(gaApp1Id!)!;
    gaApp2Code = gaCodeById.get(gaApp2Id!)!;

    // Give both applications a validation record for the first semester.
    await db.insert(studentTermValidations).values([
      {
        studentApplicationId: gaApp1Id!,
        academicTermId: firstSemester2627Id,
        status: "validated",
        gradeLevelAtValidation: "Grade 9",
        trackStrandAtValidation: null,
        validatedAt: new Date("2026-01-15T08:00:00.000Z"),
        validatedByAdminId: adminId,
        source: "digital",
        physicalValidatedOn: null,
      },
      {
        studentApplicationId: gaApp2Id!,
        academicTermId: firstSemester2627Id,
        status: "validated",
        gradeLevelAtValidation: "Grade 9",
        trackStrandAtValidation: null,
        validatedAt: new Date("2026-01-15T08:00:00.000Z"),
        validatedByAdminId: adminId,
        source: "digital",
        physicalValidatedOn: null,
      },
    ]);

    const gaProfile1 = makeProfile("Grade 10", null);
    const gaProfile2 = makeProfile("Grade 10", null);
    const gaRevision1 = await computeExpectedRevision(gaApp1Id!, gaProfile1);
    const gaRevision2 = await computeExpectedRevision(gaApp2Id!, gaProfile2);
    const gaProfiles = new Map([
      [gaApp1Id!, gaProfile1],
      [gaApp2Id!, gaProfile2],
    ]);
    const gaRevisions = new Map([
      [gaApp1Id!, gaRevision1],
      [gaApp2Id!, gaRevision2],
    ]);

    // Capture the original validation state of the first fixture.
    const [gaOrig] = await db
      .select({
        status: studentTermValidations.status,
        validatedAt: studentTermValidations.validatedAt,
        validatedByAdminId: studentTermValidations.validatedByAdminId,
        reason: studentTermValidations.reason,
      })
      .from(studentTermValidations)
      .where(
        and(
          eq(studentTermValidations.studentApplicationId, gaApp1Id!),
          eq(studentTermValidations.academicTermId, firstSemester2627Id),
        ),
      );
    gaOriginalValidation = gaOrig!;

    const beforeCounts = {
      batches: await countRows(printBatches),
      items: await countRows(printBatchItems),
      audit: await countAuditBatchCreated(),
    };

    // Make the first application's validation stale after the preview revision
    // was generated.
    await db
      .update(studentTermValidations)
      .set({ status: "revoked", validatedAt: null, validatedByAdminId: null, reason: "Stale test." })
      .where(
        and(
          eq(studentTermValidations.studentApplicationId, gaApp1Id!),
          eq(studentTermValidations.academicTermId, firstSemester2627Id),
        ),
      );

    const result = await createBatch(
      [gaApp1Id!, gaApp2Id!],
      gaProfiles,
      gaRevisions,
      templateVersion,
      adminId,
      "127.0.0.1",
    );

    assert.ok("error" in result, "Expected error result");
    assert.equal(result.code, "preview_stale");
    assert.ok(
      result.staleApplicationCodes && result.staleApplicationCodes.includes(gaApp1Code),
      "Stale application code should be identified",
    );

    const afterCounts = {
      batches: await countRows(printBatches),
      items: await countRows(printBatchItems),
      audit: await countAuditBatchCreated(),
    };

    assert.equal(afterCounts.batches, beforeCounts.batches, "No batch row should be inserted");
    assert.equal(afterCounts.items, beforeCounts.items, "No batch-item rows should be inserted");
    assert.equal(afterCounts.audit, beforeCounts.audit, "No audit entry should be inserted");
  } finally {
    // Restore the original validation state exactly (status, timestamp, admin,
    // reason), not assumed hardcoded values.
    if (gaApp1Id !== null && gaOriginalValidation !== null) {
      try {
        await db
          .update(studentTermValidations)
          .set({
            status: gaOriginalValidation.status as "validated" | "not_enrolled" | "exempt" | "revoked",
            validatedAt: gaOriginalValidation.validatedAt,
            validatedByAdminId: gaOriginalValidation.validatedByAdminId,
            reason: gaOriginalValidation.reason,
          })
          .where(
            and(
              eq(studentTermValidations.studentApplicationId, gaApp1Id),
              eq(studentTermValidations.academicTermId, firstSemester2627Id),
            ),
          );
      } catch {
        // Best-effort restore; do not mask the original test failure.
      }
    }

    // Delete only the dedicated fixtures and their validation records.
    const gaFixtureIds: number[] = [];
    if (gaApp1Id !== null) gaFixtureIds.push(gaApp1Id);
    if (gaApp2Id !== null) gaFixtureIds.push(gaApp2Id);
    if (gaFixtureIds.length > 0) {
      // Capture batch IDs referenced by these fixtures before removing items.
      const gaBatchRows = await db
        .select({ batchId: printBatchItems.batchId })
        .from(printBatchItems)
        .where(inArray(printBatchItems.applicationId, gaFixtureIds));
      const gaBatchIds = [...new Set(gaBatchRows.map((r) => r.batchId))];

      await db.delete(printBatchItems).where(inArray(printBatchItems.applicationId, gaFixtureIds));
      if (gaBatchIds.length > 0) {
        await db.delete(printBatches).where(inArray(printBatches.id, gaBatchIds));
        await db
          .delete(auditLogs)
          .where(
            and(
              eq(auditLogs.action, "batch.created"),
              inArray(
                auditLogs.entityId,
                gaBatchIds.map((id) => String(id)),
              ),
            ),
          );
      }
      await db.delete(studentTermValidations).where(inArray(studentTermValidations.studentApplicationId, gaFixtureIds));
      await db.delete(studentApplications).where(inArray(studentApplications.id, gaFixtureIds));
    }
  }
});

/* ========================================================================
   I. Transaction rollback: real failure after batch row insert
   ========================================================================

   Demonstrates genuine database rollback after writes have begun, using a
   temporary trigger in the local test database only. The trigger rejects the
   batch-item insert for a chosen fixture application; the preceding
   print_batches insert must be rolled back.
   ======================================================================== */

const ROLLBACK_TRIGGER_NAME = "tr_test_reject_batch_item";

test("I: batch-item insert failure rolls back the batch row and audit entry", async () => {
  // Verify we are operating against the validated local test database only.
  assert.ok(
    dbHost === "localhost" || dbHost === "127.0.0.1" || dbHost === "::1",
    "rollback test requires a loopback host",
  );
  assert.ok(dbName.endsWith("_test"), "rollback test requires a test database");

  let rollAppId: number | null = null;
  let originalError: unknown = null;

  try {
    // Create a dedicated approved application with a current preview revision.
    const [rollApp] = await db
      .insert(studentApplications)
      .values({
        applicationCode: "SJAA-26-ROLL01",
        studentIdNumber: "20260010",
        firstName: "Roll",
        middleName: null,
        lastName: "Back",
        suffix: null,
        gradeLevel: "Grade 10",
        trackStrand: null,
        emergencyContactName: "Parent Roll",
        emergencyContactPhone: "0917000010",
        address: "1 Rollback St, Manila",
        studentSignatureDataUrl: null,
        photoStorageKey: null,
        status: "approved",
        approvedAt: new Date("2026-09-01T08:00:00.000Z"),
      })
      .$returningId();
    rollAppId = rollApp.id;

    await db.insert(studentTermValidations).values({
      studentApplicationId: rollApp.id,
      academicTermId: firstSemester2627Id,
      status: "validated",
      gradeLevelAtValidation: "Grade 9",
      trackStrandAtValidation: null,
      validatedAt: new Date("2026-01-15T08:00:00.000Z"),
      validatedByAdminId: adminId,
      source: "digital",
      physicalValidatedOn: null,
    });

    const rollProfile = makeProfile("Grade 10", null);
    const rollRevision = await computeExpectedRevision(rollApp.id, rollProfile);

    const applicationId = Number(rollApp.id);

    const before = {
      batches: await countRows(printBatches),
      items: await countRows(printBatchItems),
      audit: await countAuditBatchCreated(),
    };

    // Remove any trigger left behind by an interrupted previous run, then
    // install the injected trigger only against the validated local _test DB.
    await pool.query(`DROP TRIGGER IF EXISTS \`${ROLLBACK_TRIGGER_NAME}\``);

    await pool.query(
      `CREATE TRIGGER \`${ROLLBACK_TRIGGER_NAME}\` BEFORE INSERT ON print_batch_items FOR EACH ROW
       BEGIN
         IF NEW.application_id = ${applicationId} THEN
           SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'injected test rollback failure';
         END IF;
       END`,
    );

    // Confirm the actual injected trigger failure, not an arbitrary rejection.
    let caughtError: unknown = null;
    try {
      await createBatch(
        [rollApp.id],
        new Map([[rollApp.id, rollProfile]]),
        new Map([[rollApp.id, rollRevision]]),
        templateVersion,
        adminId,
        "127.0.0.1",
      );
      throw new Error("createBatch did not reject despite injected trigger failure");
    } catch (err) {
      caughtError = err;
      const mysqlErr = extractMysqlError(err);
      assert.ok(
        mysqlErr.code === "ER_SIGNAL_EXCEPTION" || mysqlErr.sqlState === "45000",
        `Expected MySQL trigger signal (ER_SIGNAL_EXCEPTION/45000), got: ${err instanceof Error ? err.message : String(err)}`,
      );
      assert.ok(
        mysqlErr.message === "injected test rollback failure" ||
          mysqlErr.sqlMessage === "injected test rollback failure",
        `Expected injected trigger message, got: ${mysqlErr.message ?? mysqlErr.sqlMessage}`,
      );
    }
    assert.ok(caughtError !== null, "Expected createBatch to reject due to the injected trigger");

    // Confirm the transaction was rolled back: nothing written by createBatch
    // (batch row, items, or audit) survives.
    const after = {
      batches: await countRows(printBatches),
      items: await countRows(printBatchItems),
      audit: await countAuditBatchCreated(),
    };

    assert.equal(after.batches, before.batches, "print_batches insert should have been rolled back");
    assert.equal(after.items, before.items, "No batch items should remain");
    assert.equal(after.audit, before.audit, "No batch.created audit entry should remain");
  } catch (err) {
    originalError = err;
    throw err;
  } finally {
    // Drop the trigger in finally, including after an assertion or database failure.
    let cleanupError: unknown = null;
    try {
      await pool.query(`DROP TRIGGER IF EXISTS \`${ROLLBACK_TRIGGER_NAME}\``);
    } catch (err) {
      cleanupError = err;
    }

    // Clean up the dedicated rollback-test application and its validation records.
    if (rollAppId !== null) {
      try {
        await db.delete(studentTermValidations).where(eq(studentTermValidations.studentApplicationId, rollAppId));
        await db.delete(studentApplications).where(eq(studentApplications.id, rollAppId));
      } catch (err) {
        if (cleanupError === null) {
          cleanupError = err;
        } else {
          cleanupError = new Error(
            `Cleanup failed: ${(cleanupError as Error)?.message}; also: ${(err as Error)?.message}`,
          );
        }
      }
    }

    // Ensure a cleanup failure does not silently conceal the original test failure.
    if (originalError !== null) {
      if (cleanupError !== null) {
        throw new Error(
          `Original test failure: ${(originalError as Error)?.message}; cleanup also failed: ${(cleanupError as Error)?.message}`,
        );
      }
      throw originalError;
    }
    if (cleanupError !== null) {
      throw cleanupError;
    }
  }
});

/* ========================================================================
   Suite teardown
   ======================================================================== */

test.after(async () => {
  // Close the connection pool so the test process exits cleanly, even when
  // setup or an individual test fails. This runs after every test in the file.
  await pool.end();
});
