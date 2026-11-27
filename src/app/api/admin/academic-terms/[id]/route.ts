import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db } from "@/db";
import { academicTerms } from "@/db/schema";
import { audit } from "@/lib/audit";
import { csrfOk, requireAdminApi } from "@/lib/auth";
import { clientIp, readJsonObjectBounded } from "@/lib/request";
import { canTransitionTermStatus } from "@/lib/semester-validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function PATCH(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { ctx, error } = await requireAdminApi();
  if (error) return error;
  if (!csrfOk(req, ctx.csrfToken)) {
    return NextResponse.json({ ok: false, error: "Security validation failed." }, { status: 403 });
  }

  const id = Number.parseInt((await params).id, 10);
  if (!Number.isInteger(id) || id <= 0) {
    return NextResponse.json({ ok: false, error: "Invalid term id." }, { status: 400 });
  }
  let body: Record<string, unknown>;
  try {
    body = await readJsonObjectBounded(req, 4 * 1024);
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid request body." }, { status: 400 });
  }
  if (body.status !== "open" && body.status !== "closed") {
    return NextResponse.json({ ok: false, error: "Choose Open or Closed." }, { status: 422 });
  }
  const nextStatus: "open" | "closed" = body.status;

  const result = await db.transaction(async (tx) => {
    const [term] = await tx.select().from(academicTerms)
      .where(eq(academicTerms.id, id)).for("update").limit(1);
    if (!term) return { status: 404 as const };
    if (!canTransitionTermStatus(term.status, nextStatus)) return { status: 409 as const, current: term.status };

    await tx.update(academicTerms).set({
      status: nextStatus,
      updatedAt: new Date(),
    }).where(eq(academicTerms.id, id));
    const action = nextStatus === "open" ? "academic_term.opened" : "academic_term.closed";
    await audit({
      adminId: ctx.admin.id,
      action,
      entityType: "academic_term",
      entityId: term.id,
      metadata: { schoolYear: term.schoolYear, semester: term.semester, status: nextStatus },
      ip: clientIp(req),
    }, tx);
    return { status: 200 as const };
  });

  if (result.status === 404) {
    return NextResponse.json({ ok: false, error: "Academic term not found." }, { status: 404 });
  }
  if (result.status === 409) {
    return NextResponse.json({ ok: false, error: `A ${result.current} term cannot be changed to that state.` }, { status: 409 });
  }
  return NextResponse.json({ ok: true });
}
