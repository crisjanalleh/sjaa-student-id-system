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

  const [row] = await db
    .select({
      total: sql<number>`count(*)`,
      pending: sql<number>`coalesce(sum(case when ${notificationLogs.sentStatus} = 'pending' then 1 else 0 end), 0)`,
      latestId: sql<number>`coalesce(max(${notificationLogs.id}), 0)`,
      latestUpdatedAt: sql<string>`coalesce(date_format(max(${notificationLogs.updatedAt}), '%Y-%m-%dT%H:%i:%s.%fZ'), '')`,
    })
    .from(notificationLogs);

  const total = Number(row?.total ?? 0);
  const pending = Number(row?.pending ?? 0);
  const latestId = Number(row?.latestId ?? 0);
  const latestUpdatedAt = row?.latestUpdatedAt ?? "";
  const key = `${total}:${pending}:${latestId}:${latestUpdatedAt}`;

  return NextResponse.json(
    { ok: true, key, hasPending: pending > 0 },
    { status: 200, headers: { "Cache-Control": "no-store" } },
  );
}
