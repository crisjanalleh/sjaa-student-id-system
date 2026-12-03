import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { eq, inArray } from "drizzle-orm";
import { db, pool } from "@/db";
import {
  adminSectionSeen,
  adminUsers,
  applicationAccessTokens,
  auditLogs,
  notificationLogs,
  printBatchItems,
  printBatches,
  studentApplications,
} from "@/db/schema";
import {
  getUnreadCounts,
  markSectionSeen,
  type UnreadSection,
} from "@/lib/unread";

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
  throw new Error("Refusing to run unread integration tests against a non-local test database.");
}

const tag = randomUUID().replaceAll("-", "").slice(0, 10);
const adminIds: number[] = [];
let otherAdminId = 0;

async function insertAdmin(username: string) {
  const [row] = await db
    .insert(adminUsers)
    .values({
      username,
      passwordHash: "integration-test-only",
      fullName: `Unread Integration ${username}`,
      email: `${username}-${tag}@test.example`,
    })
    .$returningId();
  adminIds.push(row.id);
  return row.id;
}

async function setSeen(adminId: number, section: UnreadSection, seenAt: Date) {
  await db
    .insert(adminSectionSeen)
    .values({ adminUserId: adminId, section, seenAt })
    .onDuplicateKeyUpdate({ set: { seenAt } });
}

before(async () => {
  const adminId = await insertAdmin(`unread_${tag}`);
  otherAdminId = await insertAdmin(`other_${tag}`);
});

after(async () => {
  if (adminIds.length) await db.delete(adminUsers).where(inArray(adminUsers.id, adminIds));
  await pool.end();
});

test("notifications: new row after marker is unread, mark-seen clears, later row is unread again", async () => {
  const adminId = adminIds[0];
  const appIds: number[] = [];
  const notificationIds: number[] = [];
  try {
    await setSeen(adminId, "notifications", new Date(Date.now() - 60_000));

    const [app] = await db
      .insert(studentApplications)
      .values({
        applicationCode: `UNR-${tag}-n1`,
        studentIdNumber: `U${tag}n1`,
        firstName: "Test",
        middleName: null,
        lastName: "n1",
        suffix: null,
        address: "Integration test",
        gradeLevel: "Grade 10",
        trackStrand: null,
        emergencyContactName: "Test Contact",
        emergencyContactPhone: "0000000000",
        status: "pending",
      })
      .$returningId();
    appIds.push(app.id);
    const [log] = await db
      .insert(notificationLogs)
      .values({
        applicationId: app.id,
        recipientEmail: `n1-${tag}@test.example`,
        notificationType: "ready_for_claiming",
        sentStatus: "pending",
        createdAt: new Date(),
        updatedAt: new Date(),
      })
      .$returningId();
    notificationIds.push(log.id);

    const afterCreate = await getUnreadCounts(adminId);
    assert.ok(afterCreate.notifications >= 1, "new notification should be unread");

    await markSectionSeen(adminId, "notifications");
    const afterSeen = await getUnreadCounts(adminId);
    assert.equal(afterSeen.notifications, 0, "notifications cleared after mark-seen");

    // Immediate re-read must not resurrect a stale count.
    const immediate = await getUnreadCounts(adminId);
    assert.equal(immediate.notifications, 0, "no stale cached count after mark-seen");

    // A new row after the marker is unread again.
    const [log2] = await db
      .insert(notificationLogs)
      .values({
        applicationId: app.id,
        recipientEmail: `n2-${tag}@test.example`,
        notificationType: "rejection_notice",
        sentStatus: "pending",
        createdAt: new Date(),
        updatedAt: new Date(),
      })
      .$returningId();
    notificationIds.push(log2.id);
    const afterSecond = await getUnreadCounts(adminId);
    assert.ok(afterSecond.notifications >= 1, "a new notification after the marker is unread again");
  } finally {
    if (notificationIds.length) await db.delete(notificationLogs).where(inArray(notificationLogs.id, notificationIds));
    if (appIds.length) await db.delete(studentApplications).where(inArray(studentApplications.id, appIds));
  }
});

test("notifications: a delivery-status update to an old row does not create a new unread notification", async () => {
  const adminId = adminIds[0];
  const appIds: number[] = [];
  const notificationIds: number[] = [];
  try {
    await setSeen(adminId, "notifications", new Date(Date.now() - 60_000));
    const [app] = await db
      .insert(studentApplications)
      .values({
        applicationCode: `UNR-${tag}-n3`,
        studentIdNumber: `U${tag}n3`,
        firstName: "Test",
        middleName: null,
        lastName: "n3",
        suffix: null,
        address: "Integration test",
        gradeLevel: "Grade 10",
        trackStrand: null,
        emergencyContactName: "Test Contact",
        emergencyContactPhone: "0000000000",
        status: "pending",
      })
      .$returningId();
    appIds.push(app.id);
    const [log] = await db
      .insert(notificationLogs)
      .values({
        applicationId: app.id,
        recipientEmail: `n3-${tag}@test.example`,
        notificationType: "ready_for_claiming",
        sentStatus: "pending",
        createdAt: new Date(),
        updatedAt: new Date(),
      })
      .$returningId();
    notificationIds.push(log.id);

    await markSectionSeen(adminId, "notifications");
    const before = await getUnreadCounts(adminId);
    assert.equal(before.notifications, 0);

    await db
      .update(notificationLogs)
      .set({ sentStatus: "sent", sentAt: new Date(), updatedAt: new Date() })
      .where(eq(notificationLogs.id, log.id));

    const after = await getUnreadCounts(adminId);
    assert.equal(after.notifications, 0, "a status update to an old row must not create a new unread notification");
  } finally {
    if (notificationIds.length) await db.delete(notificationLogs).where(inArray(notificationLogs.id, notificationIds));
    if (appIds.length) await db.delete(studentApplications).where(inArray(studentApplications.id, appIds));
  }
});

test("print: a newly approved unbatched application is unread, and batching removes it", async () => {
  const adminId = adminIds[0];
  const appIds: number[] = [];
  const batchIds: number[] = [];
  try {
    await setSeen(adminId, "print", new Date(Date.now() - 60_000));
    const [app] = await db
      .insert(studentApplications)
      .values({
        applicationCode: `UNR-${tag}-p1`,
        studentIdNumber: `U${tag}p1`,
        firstName: "Test",
        middleName: null,
        lastName: "p1",
        suffix: null,
        address: "Integration test",
        gradeLevel: "Grade 10",
        trackStrand: null,
        emergencyContactName: "Test Contact",
        emergencyContactPhone: "0000000000",
        status: "approved",
        reviewedAt: new Date(),
        approvedAt: new Date(),
      })
      .$returningId();
    appIds.push(app.id);

    const before = await getUnreadCounts(adminId);
    assert.ok(before.print >= 1, "newly approved unbatched application should be unread for print");

    const [batch] = await db
      .insert(printBatches)
      .values({
        batchCode: `PB-${tag}-${Date.now()}`,
        cardCount: 1,
        templateVersion: 1,
        templateSnapshot: {} as never,
        createdByAdminId: adminId,
      })
      .$returningId();
    batchIds.push(batch.id);
    await db.insert(printBatchItems).values({ batchId: batch.id, applicationId: app.id, templateVersion: 1 });

    const after = await getUnreadCounts(adminId);
    assert.equal(after.print, before.print - 1, "batched application must no longer count as ready to print");
  } finally {
    if (batchIds.length) {
      await db.delete(printBatchItems).where(inArray(printBatchItems.batchId, batchIds));
      await db.delete(printBatches).where(inArray(printBatches.id, batchIds));
    }
    if (appIds.length) await db.delete(studentApplications).where(inArray(studentApplications.id, appIds));
  }
});

test("audit: own events are excluded while another admin's events count as unread", async () => {
  const adminId = adminIds[0];
  const appIds: number[] = [];
  const auditIds: number[] = [];
  try {
    await setSeen(adminId, "audit", new Date(Date.now() - 60_000));
    const [app] = await db
      .insert(studentApplications)
      .values({
        applicationCode: `UNR-${tag}-a1`,
        studentIdNumber: `U${tag}a1`,
        firstName: "Test",
        middleName: null,
        lastName: "a1",
        suffix: null,
        address: "Integration test",
        gradeLevel: "Grade 10",
        trackStrand: null,
        emergencyContactName: "Test Contact",
        emergencyContactPhone: "0000000000",
        status: "pending",
      })
      .$returningId();
    appIds.push(app.id);

    const [own] = await db
      .insert(auditLogs)
      .values({
        adminUserId: adminId,
        action: "application.reviewed",
        entityType: "application",
        entityId: String(app.id),
        createdAt: new Date(),
      })
      .$returningId();
    auditIds.push(own.id);
    const [other] = await db
      .insert(auditLogs)
      .values({
        adminUserId: otherAdminId,
        action: "application.reviewed",
        entityType: "application",
        entityId: String(app.id),
        createdAt: new Date(),
      })
      .$returningId();
    auditIds.push(other.id);

    const counts = await getUnreadCounts(adminId);
    assert.ok(counts.audit >= 1, "another admin's event should be unread");

    await markSectionSeen(adminId, "audit");
    const after = await getUnreadCounts(adminId);
    assert.equal(after.audit, 0, "own events are excluded and later events are cleared");
  } finally {
    if (auditIds.length) await db.delete(auditLogs).where(inArray(auditLogs.id, auditIds));
    if (appIds.length) await db.delete(studentApplications).where(inArray(studentApplications.id, appIds));
  }
});

test("isolation: one admin's read markers do not clear another admin's unread counts", async () => {
  const adminA = adminIds[0];
  const adminB = otherAdminId;
  const appIds: number[] = [];
  const notificationIds: number[] = [];
  try {
    const [app] = await db
      .insert(studentApplications)
      .values({
        applicationCode: `UNR-${tag}-s1`,
        studentIdNumber: `U${tag}s1`,
        firstName: "Test",
        middleName: null,
        lastName: "s1",
        suffix: null,
        address: "Integration test",
        gradeLevel: "Grade 10",
        trackStrand: null,
        emergencyContactName: "Test Contact",
        emergencyContactPhone: "0000000000",
        status: "pending",
      })
      .$returningId();
    appIds.push(app.id);
    const [log] = await db
      .insert(notificationLogs)
      .values({
        applicationId: app.id,
        recipientEmail: `s1-${tag}@test.example`,
        notificationType: "ready_for_claiming",
        sentStatus: "pending",
        createdAt: new Date(),
        updatedAt: new Date(),
      })
      .$returningId();
    notificationIds.push(log.id);

    const past = new Date(Date.now() - 60_000);
    await setSeen(adminA, "notifications", past);
    await setSeen(adminB, "notifications", past);
    assert.ok((await getUnreadCounts(adminA)).notifications >= 1);
    assert.ok((await getUnreadCounts(adminB)).notifications >= 1);

    await markSectionSeen(adminA, "notifications");
    assert.equal((await getUnreadCounts(adminA)).notifications, 0, "admin A is cleared");
    assert.ok((await getUnreadCounts(adminB)).notifications >= 1, "admin B is unaffected");
  } finally {
    if (notificationIds.length) await db.delete(notificationLogs).where(inArray(notificationLogs.id, notificationIds));
    if (appIds.length) await db.delete(studentApplications).where(inArray(studentApplications.id, appIds));
  }
});

test("precision: seen markers and counts are consistent at DATETIME(3) precision under UTC", async () => {
  const adminId = adminIds[0];
  const appIds: number[] = [];
  const notificationIds: number[] = [];
  try {
    const [app] = await db
      .insert(studentApplications)
      .values({
        applicationCode: `UNR-${tag}-pr1`,
        studentIdNumber: `U${tag}pr1`,
        firstName: "Test",
        middleName: null,
        lastName: "pr1",
        suffix: null,
        address: "Integration test",
        gradeLevel: "Grade 10",
        trackStrand: null,
        emergencyContactName: "Test Contact",
        emergencyContactPhone: "0000000000",
        status: "pending",
      })
      .$returningId();
    appIds.push(app.id);

    const created = new Date();
    const [log] = await db
      .insert(notificationLogs)
      .values({
        applicationId: app.id,
        recipientEmail: `pr1-${tag}@test.example`,
        notificationType: "ready_for_claiming",
        sentStatus: "pending",
        createdAt: created,
        updatedAt: created,
      })
      .$returningId();
    notificationIds.push(log.id);

    // Mark seen strictly after the row's creation (same Node clock as the rows).
    const seenAt = new Date(created.getTime() + 5);
    await setSeen(adminId, "notifications", seenAt);

    const counts = await getUnreadCounts(adminId);
    assert.equal(counts.notifications, 0, "row created before the marker is not unread at ms precision");

    // A row created strictly after the marker is unread.
    const later = new Date(created.getTime() + 50);
    const [log2] = await db
      .insert(notificationLogs)
      .values({
        applicationId: app.id,
        recipientEmail: `pr2-${tag}@test.example`,
        notificationType: "ready_for_claiming",
        sentStatus: "pending",
        createdAt: later,
        updatedAt: later,
      })
      .$returningId();
    notificationIds.push(log2.id);

    const after = await getUnreadCounts(adminId);
    assert.ok(after.notifications >= 1, "row created after the marker is unread");
  } finally {
    if (notificationIds.length) await db.delete(notificationLogs).where(inArray(notificationLogs.id, notificationIds));
    if (appIds.length) await db.delete(studentApplications).where(inArray(studentApplications.id, appIds));
  }
});