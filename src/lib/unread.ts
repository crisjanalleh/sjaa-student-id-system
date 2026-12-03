import { and, count, eq, gt, isNull, ne, notExists, or, sql } from "drizzle-orm";
import { db } from "@/db";
import {
  adminSectionSeen,
  applicationAccessTokens,
  auditLogs,
  notificationLogs,
  printBatchItems,
  studentApplications,
} from "@/db/schema";

export const UNREAD_SECTIONS = ["applications", "print", "qr", "notifications", "audit"] as const;
export type UnreadSection = (typeof UNREAD_SECTIONS)[number];
export type UnreadCounts = Record<UnreadSection, number>;
export const EMPTY_UNREAD: UnreadCounts = { applications: 0, print: 0, qr: 0, notifications: 0, audit: 0 };

let tableReady: Promise<unknown> | null = null;
// The table is created on first use so existing databases don't need a schema push.
function ensureTable() {
  tableReady ??= db
    .execute(sql`CREATE TABLE IF NOT EXISTS admin_section_seen (
      admin_user_id INT NOT NULL,
      section VARCHAR(32) NOT NULL,
      seen_at DATETIME(3) NOT NULL,
      PRIMARY KEY (admin_user_id, section),
      CONSTRAINT admin_section_seen_user_fk FOREIGN KEY (admin_user_id) REFERENCES admin_users(id) ON DELETE CASCADE
    )`)
    .then(() =>
      db.execute(sql`CREATE INDEX IF NOT EXISTS student_applications_status_created_idx ON student_applications (status, created_at)`),
    )
    .catch((error) => {
      tableReady = null;
      throw error;
    });
  return tableReady;
}

export function isUnreadSection(value: unknown): value is UnreadSection {
  return typeof value === "string" && (UNREAD_SECTIONS as readonly string[]).includes(value);
}

// Base eligibility for the Batch Print "Ready to Print" list: approved,
// active, and not yet attached to a print batch. Shared by the Batch Print page
// and the unread query so the two predicates cannot drift apart.
export function readyToPrintBaseWhere() {
  return and(
    isNull(studentApplications.deletedAt),
    eq(studentApplications.status, "approved"),
    notExists(
      db
        .select({ id: printBatchItems.id })
        .from(printBatchItems)
        .where(eq(printBatchItems.applicationId, studentApplications.id)),
    ),
  );
}

// Batch Print unread: base eligibility plus the newly-approved-after-marker rule.
export function readyToPrintWhere(seenAt: Date) {
  return and(readyToPrintBaseWhere(), gt(studentApplications.reviewedAt, seenAt));
}

// The page lists every access-token row (including revoked/expired ones), so the
// unread count uses the same unfiltered rule: tokens created after the marker.
export function qrUnreadWhere(seenAt: Date) {
  return gt(applicationAccessTokens.createdAt, seenAt);
}

// "New" notifications are newly created rows only; delivery-status and
// acknowledgement updates to older rows are surfaced by the log's sync poll,
// not by the unread badge.
export function notificationsUnreadWhere(seenAt: Date) {
  return gt(notificationLogs.createdAt, seenAt);
}

// Your own actions are never "new" to you.
export function auditUnreadWhere(adminId: number, seenAt: Date) {
  return and(
    gt(auditLogs.createdAt, seenAt),
    or(isNull(auditLogs.adminUserId), ne(auditLogs.adminUserId, adminId)),
  );
}

export function applicationsUnreadWhere(seenAt: Date) {
  return and(isNull(studentApplications.deletedAt), gt(studentApplications.createdAt, seenAt));
}

// Read the per-admin seen markers, creating any missing section from "now" so
// first-time admins start from the current moment rather than the whole
// history. The marker uses the same Node clock as the application/audit/
// notification record timestamps, keeping comparisons on a single clock.
async function readSeenMarkers(adminId: number): Promise<Map<UnreadSection, Date>> {
  await ensureTable();
  let rows = await db.select().from(adminSectionSeen).where(eq(adminSectionSeen.adminUserId, adminId));
  const missing = UNREAD_SECTIONS.filter((section) => !rows.some((row) => row.section === section));
  if (missing.length) {
    const now = new Date();
    await db
      .insert(adminSectionSeen)
      .values(missing.map((section) => ({ adminUserId: adminId, section, seenAt: now })))
      .onDuplicateKeyUpdate({ set: { adminUserId: sql`admin_user_id` } });
    rows = await db.select().from(adminSectionSeen).where(eq(adminSectionSeen.adminUserId, adminId));
  }
  const bySection = new Map<UnreadSection, Date>();
  for (const section of UNREAD_SECTIONS) {
    const row = rows.find((candidate) => candidate.section === section);
    if (row) bySection.set(section, row.seenAt);
  }
  return bySection;
}

async function compute(adminId: number): Promise<UnreadCounts> {
  const seen = await readSeenMarkers(adminId);
  const n = (result: { n: number }[]) => Number(result[0]?.n ?? 0);
  const [applications, print, qr, notifications, audit] = await Promise.all([
    db.select({ n: count() }).from(studentApplications).where(applicationsUnreadWhere(seen.get("applications")!)),
    db.select({ n: count() }).from(studentApplications).where(readyToPrintWhere(seen.get("print")!)),
    db.select({ n: count() }).from(applicationAccessTokens).where(qrUnreadWhere(seen.get("qr")!)),
    db.select({ n: count() }).from(notificationLogs).where(notificationsUnreadWhere(seen.get("notifications")!)),
    db.select({ n: count() }).from(auditLogs).where(auditUnreadWhere(adminId, seen.get("audit")!)),
  ]);
  return {
    applications: n(applications),
    print: n(print),
    qr: n(qr),
    notifications: n(notifications),
    audit: n(audit),
  };
}

// Each call runs the aggregate queries against the database — the source of
// truth. The previous process-local 3s cache could hand a pre-mark snapshot to
// a later caller (and could not be invalidated across instances), so it was
// removed rather than made "more correct". The five count queries are cheap and
// the admin shell polls at a low frequency with backoff.
export function getUnreadCounts(adminId: number): Promise<UnreadCounts> {
  return compute(adminId);
}

export async function markSectionSeen(adminId: number, section: UnreadSection) {
  await ensureTable();
  // Same Node clock as the record timestamps, so the marker and the rows it is
  // compared against never come from unsynchronized clocks.
  const seenAt = new Date();
  await db
    .insert(adminSectionSeen)
    .values({ adminUserId: adminId, section, seenAt })
    .onDuplicateKeyUpdate({ set: { seenAt } });
  // Callers that need the post-mark counts must use getUnreadCounts(), which is
  // always computed fresh; never reuse a snapshot taken before this write.
}