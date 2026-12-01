import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { and, eq, inArray, sql } from "drizzle-orm";
import { db, pool } from "@/db";
import {
  academicTerms,
  adminUsers,
  auditLogs,
  studentApplications,
  studentTermValidations,
} from "@/db/schema";
import { mutateSemesterValidation } from "@/lib/semester-validation-mutation";

const testUrl = process.env.TEST_DATABASE_URL;
if (!testUrl || process.env.DATABASE_URL !== testUrl) {
  throw new Error("DATABASE_URL and TEST_DATABASE_URL must both target the same local _test database.");
}
const parsedTestUrl = new URL(testUrl);
if (
  parsedTestUrl.protocol !== "mysql:" ||
  !["localhost", "127.0.0.1", "::1"].includes(parsedTestUrl.hostname.replace(/^\[|\]$/g, "").toLowerCase()) ||
  !decodeURIComponent(parsedTestUrl.pathname.slice(1)).endsWith("_test")
) {
  throw new Error("Refusing to run semester-validation integration tests against a non-local test database.");
}

const fixtureTag = randomUUID().replaceAll("-", "").slice(0, 10);
const appIds: number[] = [];
const termIds: number[] = [];
let adminId = 0;
let openTermId = 0;
let closedTermId = 0;
const initialVersion = new Date("2026-01-02T03:04:05.000Z");

async function readValidation(applicationId: number, termId: number) {
  const [record] = await db.select().from(studentTermValidations).where(and(
    eq(studentTermValidations.studentApplicationId, applicationId),
    eq(studentTermValidations.academicTermId, termId),
  ));
  return record;
}

async function auditCount(applicationId: number, action: string) {
  const rows = await db.select({ id: auditLogs.id }).from(auditLogs).where(and(
    eq(auditLogs.entityType, "application"),
    eq(auditLogs.entityId, String(applicationId)),
    eq(auditLogs.action, action),
  ));
  return rows.length;
}

function mutate(
  applicationId: number,
  termId: number,
  action: "validated" | "not_enrolled" | "exempt" | "revoked" | "correct" | "historical_validated" | "historical_correction",
  expectedUpdatedAt: string | null,
  gradeLevel = "Grade 10",
  trackStrand = "",
) {
  return mutateSemesterValidation({
    applicationId,
    termId,
    action,
    gradeLevel,
    trackStrand,
    reason: "Recorded during integration test",
    physicalValidatedOn: null,
    expectedUpdatedAt,
    adminId,
    ip: "127.0.0.1",
  });
}

before(async () => {
  const [admin] = await db.insert(adminUsers).values({
    username: `validation_${fixtureTag}`,
    passwordHash: "integration-test-only",
    fullName: "Validation Concurrency Integration",
    email: `validation-${fixtureTag}@test.example`,
  }).$returningId();
  adminId = admin.id;

  const terms = await db.insert(academicTerms).values([
    { schoolYear: "2098-2099", semester: "first", status: "open", createdByAdminId: adminId },
    { schoolYear: "2098-2099", semester: "second", status: "closed", createdByAdminId: adminId },
  ]).$returningId();
  [openTermId, closedTermId] = terms.map(({ id }) => id);
  termIds.push(openTermId, closedTermId);

  const applications = await db.insert(studentApplications).values(
    ["STALE", "RACE", "EMPTY", "HISTORICAL", "TRANSITIONS"].map((label) => ({
      applicationCode: `VAL-${fixtureTag}-${label}`,
      studentIdNumber: `V${fixtureTag}${label}`,
      firstName: "Test",
      middleName: null,
      lastName: label,
      suffix: null,
      address: "Integration test",
      gradeLevel: "Grade 10",
      trackStrand: null,
      emergencyContactName: "Test Contact",
      emergencyContactPhone: "0000000000",
      status: "approved" as const,
    })),
  ).$returningId();
  appIds.push(...applications.map(({ id }) => id));

  await db.insert(studentTermValidations).values([
    ...applications.slice(0, 2).map(({ id }) => ({
      studentApplicationId: id,
      academicTermId: openTermId,
      status: "validated" as const,
      gradeLevelAtValidation: "Grade 10",
      trackStrandAtValidation: null,
      validatedAt: initialVersion,
      validatedByAdminId: adminId,
      reason: null,
      source: "digital" as const,
      physicalValidatedOn: null,
      createdAt: initialVersion,
      updatedAt: initialVersion,
    })),
    {
      studentApplicationId: applications[3].id,
      academicTermId: closedTermId,
      status: "revoked" as const,
      gradeLevelAtValidation: "Grade 10",
      trackStrandAtValidation: null,
      validatedAt: null,
      validatedByAdminId: null,
      reason: "Previously revoked",
      source: "digital" as const,
      physicalValidatedOn: null,
      createdAt: initialVersion,
      updatedAt: initialVersion,
    },
    {
      studentApplicationId: applications[4].id,
      academicTermId: openTermId,
      status: "validated" as const,
      gradeLevelAtValidation: "Grade 10",
      trackStrandAtValidation: null,
      validatedAt: initialVersion,
      validatedByAdminId: adminId,
      reason: null,
      source: "digital" as const,
      physicalValidatedOn: null,
      createdAt: initialVersion,
      updatedAt: initialVersion,
    },
  ]);
});

after(async () => {
  if (appIds.length > 0) {
    await db.delete(studentTermValidations).where(inArray(studentTermValidations.studentApplicationId, appIds));
    await db.delete(auditLogs).where(and(
      eq(auditLogs.entityType, "application"),
      inArray(auditLogs.entityId, appIds.map(String)),
    ));
    await db.delete(studentApplications).where(inArray(studentApplications.id, appIds));
  }
  if (termIds.length > 0) await db.delete(academicTerms).where(inArray(academicTerms.id, termIds));
  if (adminId > 0) await db.delete(adminUsers).where(eq(adminUsers.id, adminId));
  await pool.end();
});

test("a stale ordinary correction conflicts without changing the row or adding audit history", async () => {
  const applicationId = appIds[0];
  const originalUpdatedAt = initialVersion.toISOString();
  const first = await mutate(applicationId, openTermId, "correct", originalUpdatedAt, "Grade 11", "STEM");
  assert.equal(first.status, 200);
  const auditBeforeStale = await auditCount(applicationId, "semester_validation.changed");

  const stale = await mutate(applicationId, openTermId, "correct", originalUpdatedAt, "Grade 12", "STEM");
  assert.deepEqual(stale, { status: 409, type: "stale_validation" });
  const record = await readValidation(applicationId, openTermId);
  assert.equal(record?.gradeLevelAtValidation, "Grade 11");
  assert.equal(record?.trackStrandAtValidation, "STEM");
  assert.equal(await auditCount(applicationId, "semester_validation.changed"), auditBeforeStale);
  const [application] = await db.select().from(studentApplications).where(eq(studentApplications.id, applicationId));
  assert.equal(application.status, "approved");
});

test("concurrent corrections using one original version allow only one write", async () => {
  const applicationId = appIds[1];
  const originalUpdatedAt = initialVersion.toISOString();
  const results = await Promise.all([
    mutate(applicationId, openTermId, "correct", originalUpdatedAt, "Grade 11", "STEM"),
    mutate(applicationId, openTermId, "correct", originalUpdatedAt, "Grade 12", "STEM"),
  ]);
  assert.equal(results.filter(({ status }) => status === 200).length, 1);
  const conflict = results.find((result) => result.status === 409);
  assert.ok(conflict);
  if (conflict.status === 409) assert.equal(conflict.type, "stale_validation");

  const record = await readValidation(applicationId, openTermId);
  assert.equal(record?.gradeLevelAtValidation, results[0].status === 200 ? "Grade 11" : "Grade 12");
  assert.equal(record?.trackStrandAtValidation, "STEM");
  assert.equal(await auditCount(applicationId, "semester_validation.changed"), 1);
});

test("an initially empty validation row cannot be overwritten by a second stale form", async () => {
  const applicationId = appIds[2];
  const results = await Promise.all([
    mutate(applicationId, openTermId, "validated", null),
    mutate(applicationId, openTermId, "not_enrolled", null),
  ]);
  assert.equal(results.filter(({ status }) => status === 200).length, 1);
  const conflicts = results.filter((result) => result.status === 409);
  assert.deepEqual(conflicts, [{ status: 409, type: "stale_validation" }]);

  const record = await readValidation(applicationId, openTermId);
  assert.equal(record?.status, results[0].status === 200 ? "validated" : "not_enrolled");
  const records = await db.select({ id: studentTermValidations.id })
    .from(studentTermValidations)
    .where(and(
      eq(studentTermValidations.studentApplicationId, applicationId),
      eq(studentTermValidations.academicTermId, openTermId),
    ));
  assert.equal(records.length, 1);
  assert.equal(await auditCount(applicationId, "semester_validation.recorded"), 1);
});

test("historical correction still preserves previous state and rejects a stale version", async () => {
  const applicationId = appIds[3];
  const originalUpdatedAt = initialVersion.toISOString();
  const corrected = await mutate(
    applicationId,
    closedTermId,
    "historical_correction",
    originalUpdatedAt,
  );
  assert.equal(corrected.status, 200);

  const stale = await mutate(
    applicationId,
    closedTermId,
    "historical_correction",
    originalUpdatedAt,
  );
  assert.deepEqual(stale, { status: 409, type: "stale_validation" });
  const [audit] = await db.select({
    previousStatus: sql<string>`JSON_UNQUOTE(JSON_EXTRACT(${auditLogs.metadataJson}, '$.previousState.status'))`,
  }).from(auditLogs).where(and(
    eq(auditLogs.entityType, "application"),
    eq(auditLogs.entityId, String(applicationId)),
    eq(auditLogs.action, "semester_validation.historical_corrected"),
  ));
  assert.equal(audit?.previousStatus, "revoked");
  const record = await readValidation(applicationId, closedTermId);
  assert.equal(record?.status, "validated");
  assert.equal(record?.source, "physical_id_stamp");
  const historicalEntry = await mutate(
    applicationId,
    closedTermId,
    "historical_validated",
    null,
  );
  assert.deepEqual(historicalEntry, { status: 409, type: "existing_validation" });
});

test("current versions preserve normal transition and correction rules", async () => {
  const applicationId = appIds[4];
  const firstVersion = (await readValidation(applicationId, openTermId))!.updatedAt.toISOString();
  const revoked = await mutate(applicationId, openTermId, "revoked", firstVersion);
  assert.equal(revoked.status, 200);
  const revokedVersion = (await readValidation(applicationId, openTermId))!.updatedAt.toISOString();
  const corrected = await mutate(applicationId, openTermId, "correct", revokedVersion, "Grade 11", "STEM");
  assert.equal(corrected.status, 200);
  const correctedVersion = (await readValidation(applicationId, openTermId))!.updatedAt.toISOString();
  const revalidated = await mutate(applicationId, openTermId, "validated", correctedVersion);
  assert.equal(revalidated.status, 200);
  assert.equal((await readValidation(applicationId, openTermId))?.status, "validated");
  assert.equal(await auditCount(applicationId, "semester_validation.revoked"), 1);
  assert.equal(await auditCount(applicationId, "semester_validation.changed"), 2);
});
