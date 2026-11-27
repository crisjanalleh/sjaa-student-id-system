import { and, eq, inArray, isNull } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db } from "@/db";
import {
  academicTerms,
  adminUsers,
  studentApplications,
  studentTermValidations,
} from "@/db/schema";
import { audit } from "@/lib/audit";
import { requireAdminApi } from "@/lib/auth";
import { formatDateTime, fullName } from "@/lib/format";
import { clientIp } from "@/lib/request";
import { csvCell } from "@/lib/csv";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const { ctx, error } = await requireAdminApi();
  if (error) return error;
  const termId = Number(new URL(req.url).searchParams.get("termId"));
  if (!Number.isInteger(termId) || termId <= 0) {
    return NextResponse.json({ ok: false, error: "Select an academic term." }, { status: 400 });
  }
  const [term] = await db.select().from(academicTerms).where(eq(academicTerms.id, termId)).limit(1);
  if (!term) return NextResponse.json({ ok: false, error: "Academic term not found." }, { status: 404 });

  const rows = await db.select({
    application: studentApplications,
    validation: studentTermValidations,
    validatingAdminName: adminUsers.fullName,
  }).from(studentApplications)
    .leftJoin(studentTermValidations, and(
      eq(studentTermValidations.studentApplicationId, studentApplications.id),
      eq(studentTermValidations.academicTermId, termId),
    ))
    .leftJoin(adminUsers, eq(adminUsers.id, studentTermValidations.validatedByAdminId))
    .where(and(
      isNull(studentApplications.deletedAt),
      inArray(studentApplications.status, ["approved", "printed", "claimed"]),
    ))
    .orderBy(studentApplications.lastName, studentApplications.firstName);

  const header = [
    "Student name", "Student ID/LRN", "Grade", "Track/strand",
    "School year", "Semester", "Validation status", "Validation source",
    "Physical validation date", "Validation reason", "Digital record date", "Recorded by",
  ];
  const lines = [header.map(csvCell).join(",")];
  for (const { application, validation, validatingAdminName } of rows) {
    lines.push([
      fullName(application),
      application.studentIdNumber,
      validation?.gradeLevelAtValidation ?? application.gradeLevel,
      validation?.trackStrandAtValidation ?? application.trackStrand,
      term.schoolYear,
      term.semester === "first" ? "First Semester" : "Second Semester",
      validation?.status ?? "Not yet validated",
      validation?.source === "physical_id_stamp" ? "Physical ID stamp/sticker" : validation?.source ?? "",
      validation?.physicalValidatedOn ?? "",
      validation?.reason ?? "",
      validation?.status === "validated" && validation.validatedAt
        ? formatDateTime(validation.validatedAt)
        : "",
      validation?.status === "validated" ? validatingAdminName : "",
    ].map(csvCell).join(","));
  }

  await audit({
    adminId: ctx.admin.id,
    action: "semester_validation.exported",
    entityType: "academic_term",
    entityId: term.id,
    metadata: { schoolYear: term.schoolYear, semester: term.semester, rows: rows.length },
    ip: clientIp(req),
  });
  const csv = `\uFEFF${lines.join("\r\n")}`;
  const filename = `SJAA-validation-${term.schoolYear}-${term.semester}.csv`;
  return new Response(csv, {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="${filename}"`,
      "cache-control": "private, no-store",
      "x-content-type-options": "nosniff",
    },
  });
}
