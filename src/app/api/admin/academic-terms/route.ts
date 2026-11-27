import { NextResponse } from "next/server";
import { db } from "@/db";
import { academicTerms } from "@/db/schema";
import { audit } from "@/lib/audit";
import { csrfOk, requireAdminApi } from "@/lib/auth";
import { isDuplicateEntry } from "@/lib/db-errors";
import { clientIp, readJsonObjectBounded, RequestBodyTooLargeError } from "@/lib/request";
import { normalizeSchoolYear } from "@/lib/school-year";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function validDate(value: unknown): string | null | undefined {
  if (value === null || value === "") return null;
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value
    ? undefined
    : value;
}

export async function POST(req: Request) {
  const { ctx, error } = await requireAdminApi();
  if (error) return error;
  if (!csrfOk(req, ctx.csrfToken)) {
    return NextResponse.json({ ok: false, error: "Security validation failed." }, { status: 403 });
  }

  let body: Record<string, unknown>;
  try {
    body = await readJsonObjectBounded(req, 8 * 1024);
  } catch (err) {
    const status = err instanceof RequestBodyTooLargeError ? 413 : 400;
    return NextResponse.json({ ok: false, error: "Invalid request body." }, { status });
  }
  const schoolYear = normalizeSchoolYear(body.schoolYear);
  const semester = body.semester;
  const startsOn = validDate(body.startsOn);
  const endsOn = validDate(body.endsOn);
  if (!schoolYear || (semester !== "first" && semester !== "second")) {
    return NextResponse.json({ ok: false, error: "Enter a valid school year and semester." }, { status: 422 });
  }
  if (startsOn === undefined || endsOn === undefined || (startsOn && endsOn && startsOn > endsOn)) {
    return NextResponse.json({ ok: false, error: "Enter valid term dates in chronological order." }, { status: 422 });
  }

  try {
    const result = await db.transaction(async (tx) => {
      const [term] = await tx.insert(academicTerms).values({
        schoolYear,
        semester,
        startsOn,
        endsOn,
        createdByAdminId: ctx.admin.id,
      }).$returningId();
      await audit({
        adminId: ctx.admin.id,
        action: "academic_term.created",
        entityType: "academic_term",
        entityId: term.id,
        metadata: { schoolYear, semester, status: "draft" },
        ip: clientIp(req),
      }, tx);
      return term.id;
    });
    return NextResponse.json({ ok: true, id: result }, { status: 201 });
  } catch (err) {
    if (isDuplicateEntry(err)) {
      return NextResponse.json({ ok: false, error: "A term already exists for that school year and semester." }, { status: 409 });
    }
    throw err;
  }
}
