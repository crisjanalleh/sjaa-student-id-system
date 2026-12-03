import { sql } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db } from "@/db";
import { notificationLogs } from "@/db/schema";
import { requireAdminApi } from "@/lib/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const { error } = await requireAdminApi();
  if (error) return error;

  // The key must change on ANY committed change to a row the log displays:
  //  - a new row (total / latestId change),
  //  - a status transition or retry (pending count, or a status fingerprint),
  //  - an acknowledgement (acknowledged count),
  //  - an update to an OLDER row, which max(updatedAt) alone can miss when a
  //    newer row already holds a later updatedAt. A per-status/ack aggregate
  //    fingerprint plus count/sum checksums catches older-row updates without
  //    loading every row.
  const [row] = await db
    .select({
      total: sql<number>`count(*)`,
      pending: sql<number>`coalesce(sum(case when ${notificationLogs.sentStatus} = 'pending' then 1 else 0 end), 0)`,
      sent: sql<number>`coalesce(sum(case when ${notificationLogs.sentStatus} = 'sent' then 1 else 0 end), 0)`,
      failed: sql<number>`coalesce(sum(case when ${notificationLogs.sentStatus} = 'failed' then 1 else 0 end), 0)`,
      acknowledged: sql<number>`coalesce(sum(case when ${notificationLogs.acknowledgedAt} is not null then 1 else 0 end), 0)`,
      latestId: sql<number>`coalesce(max(${notificationLogs.id}), 0)`,
      // A committed order-independent checksum over every row's mutable state.
      // XOR of per-row hash values changes whenever any row's status, ack,
      // attempt count, or updatedAt changes — including older rows.
      fingerprint: sql<string>`coalesce(hex(bit_xor(crc32(concat_ws('|', ${notificationLogs.id}, ${notificationLogs.sentStatus}, coalesce(${notificationLogs.acknowledgedAt}, ''), ${notificationLogs.attempts}, date_format(${notificationLogs.updatedAt}, '%Y-%m-%dT%H:%i:%s.%f'))))), '')`,
    })
    .from(notificationLogs);

  const total = Number(row?.total ?? 0);
  const pending = Number(row?.pending ?? 0);
  const sent = Number(row?.sent ?? 0);
  const failed = Number(row?.failed ?? 0);
  const acknowledged = Number(row?.acknowledged ?? 0);
  const latestId = Number(row?.latestId ?? 0);
  const fingerprint = row?.fingerprint ?? "";
  const key = `${total}:${pending}:${sent}:${failed}:${acknowledged}:${latestId}:${fingerprint}`;

  return NextResponse.json(
    { ok: true, key, hasPending: pending > 0 },
    { status: 200, headers: { "Cache-Control": "no-store" } },
  );
}
