import {
  and,
  count,
  eq,
  inArray,
  isNull,
  like,
  or,
  sql,
} from "drizzle-orm";
import { NextResponse } from "next/server";
import { db } from "@/db";
import {
  academicTerms,
  adminUsers,
  studentApplications,
  studentTermValidations,
} from "@/db/schema";
import { csrfOk, requireAdminApi } from "@/lib/auth";
import { isDuplicateEntry } from "@/lib/db-errors";
import { GRADE_LEVELS, TRACK_STRANDS } from "@/lib/fields";
import { cleanText } from "@/lib/validate";
import { clientIp, readJsonObjectBounded, RequestBodyTooLargeError } from "@/lib/request";
import { isCanonicalValidationVersion } from "@/lib/semester-validation";
import {
  mutateSemesterValidation,
  type ValidationMutationAction,
  type ValidationMutationResult,
} from "@/lib/semester-validation-mutation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ELIGIBLE_STATUSES = ["approved", "printed", "claimed"] as const;
const VALIDATION_ACTIONS = ["validated", "not_enrolled", "exempt", "revoked", "correct", "historical_validated", "historical_correction"] as const;
const PAGE_SIZE = 15;

function json(status: number, body: Record<string, unknown>) {
  return NextResponse.json(body, { status });
}

export async function GET(req: Request) {
  try {
    return await getValidationRegister(req);
  } catch (error) {
    console.error("semester validation register request failed", error);
    return json(500, {
      ok: false,
      error: "Could not load the validation register. Check the server logs and database schema.",
    });
  }
}

async function getValidationRegister(req: Request) {
  const { error } = await requireAdminApi();
  if (error) return error;

  const url = new URL(req.url);
  const termId = Number(url.searchParams.get("termId"));
  const page = Math.max(1, Math.min(100_000, Number(url.searchParams.get("page")) || 1));
  const search = cleanText(url.searchParams.get("search")).slice(0, 100);
  const grade = cleanText(url.searchParams.get("grade")).slice(0, 40);
  const strand = cleanText(url.searchParams.get("strand")).slice(0, 120);
  const status = url.searchParams.get("status") || "";
  if (!Number.isInteger(termId) || termId <= 0) return json(400, { ok: false, error: "Select an academic term." });
  if (grade && !(GRADE_LEVELS as readonly string[]).includes(grade)) return json(422, { ok: false, error: "Invalid grade filter." });
  if (strand && !(TRACK_STRANDS as readonly string[]).includes(strand)) return json(422, { ok: false, error: "Invalid strand filter." });
  if (status && !["validated", "not_enrolled", "exempt", "revoked", "not_yet_validated"].includes(status)) {
    return json(422, { ok: false, error: "Invalid validation status filter." });
  }

  const [term] = await db.select().from(academicTerms).where(eq(academicTerms.id, termId)).limit(1);
  if (!term) return json(404, { ok: false, error: "Academic term not found." });

  const eligibleWhere = and(
    isNull(studentApplications.deletedAt),
    inArray(studentApplications.status, [...ELIGIBLE_STATUSES]),
  );
  const validationJoin = and(
    eq(studentTermValidations.studentApplicationId, studentApplications.id),
    eq(studentTermValidations.academicTermId, termId),
  );
  const effectiveGrade = sql<string>`coalesce(${studentTermValidations.gradeLevelAtValidation}, ${studentApplications.gradeLevel})`;
  const effectiveStrand = sql<string>`coalesce(${studentTermValidations.trackStrandAtValidation}, ${studentApplications.trackStrand})`;
  const conditions = [eligibleWhere];
  if (search) {
    const pattern = `%${search}%`;
    const fullName = sql<string>`concat_ws(' ', ${studentApplications.firstName}, ${studentApplications.middleName}, ${studentApplications.lastName}, ${studentApplications.suffix})`;
    conditions.push(or(
      like(fullName, pattern),
      like(studentApplications.studentIdNumber, pattern),
      like(studentApplications.applicationCode, pattern),
    )!);
  }
  if (grade) conditions.push(eq(effectiveGrade, grade));
  if (strand) conditions.push(eq(effectiveStrand, strand));
  if (status === "not_yet_validated") conditions.push(isNull(studentTermValidations.id));
  else if (status) conditions.push(eq(studentTermValidations.status, status as "validated" | "not_enrolled" | "exempt" | "revoked"));

  const [totalRow] = await db.select({ total: count() })
    .from(studentApplications).where(eligibleWhere);
  const summaryRows = await db.select({
    status: studentTermValidations.status,
    total: count(),
  }).from(studentApplications)
    .leftJoin(studentTermValidations, validationJoin)
    .where(eligibleWhere)
    .groupBy(studentTermValidations.status);
  const summary = {
    eligible: totalRow.total,
    validated: 0,
    notYetValidated: 0,
    notEnrolled: 0,
    exempt: 0,
    revoked: 0,
  };
  for (const row of summaryRows) {
    if (row.status === "validated") summary.validated = row.total;
    else if (row.status === "not_enrolled") summary.notEnrolled = row.total;
    else if (row.status === "exempt") summary.exempt = row.total;
    else if (row.status === "revoked") summary.revoked = row.total;
    else summary.notYetValidated = row.total;
  }

  const [filteredCount] = await db.select({ total: count() })
    .from(studentApplications)
    .leftJoin(studentTermValidations, validationJoin)
    .where(and(...conditions));
  const rows = await db.select({
    application: studentApplications,
    validation: studentTermValidations,
    validatingAdminName: adminUsers.fullName,
  }).from(studentApplications)
    .leftJoin(studentTermValidations, validationJoin)
    .leftJoin(adminUsers, eq(adminUsers.id, studentTermValidations.validatedByAdminId))
    .where(and(...conditions))
    .orderBy(studentApplications.lastName, studentApplications.firstName)
    .limit(PAGE_SIZE)
    .offset((page - 1) * PAGE_SIZE);

  return NextResponse.json({
    ok: true,
    term,
    summary,
    page,
    pageSize: PAGE_SIZE,
    total: filteredCount.total,
    rows: rows.map(({ application, validation, validatingAdminName }) => ({
      id: application.id,
      applicationCode: application.applicationCode,
      studentIdNumber: application.studentIdNumber,
      firstName: application.firstName,
      middleName: application.middleName,
      lastName: application.lastName,
      suffix: application.suffix,
      gradeLevel: validation?.gradeLevelAtValidation ?? application.gradeLevel,
      trackStrand: validation?.trackStrandAtValidation ?? application.trackStrand,
      applicationStatus: application.status,
      validationStatus: validation?.status ?? "not_yet_validated",
      validatedAt: validation?.validatedAt ?? null,
      validatingAdminName: validatingAdminName ?? null,
      reason: validation?.reason ?? null,
      source: validation?.source ?? null,
      physicalValidatedOn: validation?.physicalValidatedOn ?? null,
      validationUpdatedAt: validation?.updatedAt?.toISOString() ?? null,
    })),
  }, { headers: { "cache-control": "private, no-store" } });
}

export async function POST(req: Request) {
  try {
    return await updateValidation(req);
  } catch (error) {
    console.error("semester validation update request failed", error);
    return json(500, {
      ok: false,
      error: "The validation update could not be confirmed. Refresh the register before retrying.",
    });
  }
}

async function updateValidation(req: Request) {
  const { ctx, error } = await requireAdminApi();
  if (error) return error;
  if (!csrfOk(req, ctx.csrfToken)) return json(403, { ok: false, error: "Security validation failed." });

  let body: Record<string, unknown>;
  try {
    body = await readJsonObjectBounded(req, 8 * 1024);
  } catch (err) {
    return json(err instanceof RequestBodyTooLargeError ? 413 : 400, { ok: false, error: "Invalid request body." });
  }
  const applicationId = Number(body.applicationId);
  const termId = Number(body.termId);
  const action = body.action;
  const gradeLevel = cleanText(body.gradeLevel);
  const trackStrand = cleanText(body.trackStrand);
  const reason = cleanText(body.reason);
  const isHistoricalEntry = action === "historical_validated";
  const isHistoricalCorrection = action === "historical_correction";
  const isHistorical = isHistoricalEntry || isHistoricalCorrection;
  const physicalStampVerified = body.physicalStampVerified === true;
  const expectedUpdatedAt = body.expectedUpdatedAt;
  const physicalValidatedOn = body.physicalValidatedOn == null || body.physicalValidatedOn === ""
    ? null
    : body.physicalValidatedOn;
  if (!Number.isInteger(applicationId) || applicationId <= 0 || !Number.isInteger(termId) || termId <= 0) {
    return json(400, { ok: false, error: "Invalid student or term." });
  }
  if (typeof action !== "string" || !(VALIDATION_ACTIONS as readonly string[]).includes(action)) {
    return json(422, { ok: false, error: "Select a valid validation action." });
  }
  let expectedVersion: string | null;
  if (expectedUpdatedAt === null) {
    expectedVersion = null;
  } else if (isCanonicalValidationVersion(expectedUpdatedAt)) {
    expectedVersion = expectedUpdatedAt;
  } else {
    return json(422, {
      ok: false,
      error: isHistoricalCorrection
        ? "The validation record changed. Refresh the register before correcting it."
        : "The validation record changed. Refresh the register before saving.",
    });
  }
  if (
    physicalValidatedOn !== null &&
    (typeof physicalValidatedOn !== "string" ||
      !/^\d{4}-\d{2}-\d{2}$/.test(physicalValidatedOn) ||
      !Number.isFinite(Date.parse(`${physicalValidatedOn}T00:00:00.000Z`)) ||
      new Date(Date.parse(`${physicalValidatedOn}T00:00:00.000Z`)).toISOString().slice(0, 10) !== physicalValidatedOn)
  ) {
    return json(422, { ok: false, error: "Enter a valid original physical validation date, or leave it blank if unknown." });
  }
  if (!isHistorical && physicalValidatedOn !== null) {
    return json(422, { ok: false, error: "The original physical date is only accepted for historical validation entry." });
  }
  if (reason.length > 500) return json(422, { ok: false, error: "Reason must be 500 characters or fewer." });
  if (!(GRADE_LEVELS as readonly string[]).includes(gradeLevel)) {
    return json(422, { ok: false, error: "Select a valid grade level." });
  }
  const shs = gradeLevel === "Grade 11" || gradeLevel === "Grade 12";
  if ((shs && !(TRACK_STRANDS as readonly string[]).includes(trackStrand)) || (!shs && trackStrand)) {
    return json(422, { ok: false, error: "Select a valid track/strand for the selected grade." });
  }
  if ((action !== "validated" || isHistorical) && reason.length < 8) {
    return json(422, { ok: false, error: "Enter a reason of at least 8 characters." });
  }
  if (isHistorical && !physicalStampVerified) {
    return json(422, { ok: false, error: "Explicitly confirm that the physical ID stamp or sticker was verified." });
  }
  if (
    isHistoricalCorrection &&
    expectedVersion === null
  ) {
    return json(422, { ok: false, error: "The validation record changed. Refresh the register before correcting it." });
  }

  try {
    const result = await mutateSemesterValidation({
      applicationId,
      termId,
      action: action as ValidationMutationAction,
      gradeLevel,
      trackStrand,
      reason,
      physicalValidatedOn: physicalValidatedOn as string | null,
      expectedUpdatedAt: expectedVersion,
      adminId: ctx.admin.id,
      ip: clientIp(req),
    });

    return validationMutationResponse(result);
  } catch (err) {
    if (isDuplicateEntry(err)) {
      return json(409, { ok: false, error: "A validation already exists for this student and term. Refresh the register and try again." });
    }
    throw err;
  }
}

function validationMutationResponse(result: ValidationMutationResult) {
  if (result.status === 404) return json(404, { ok: false, error: "Academic term not found." });
  if (result.status === 409) {
    const message = result.type === "term"
      ? `This term is ${result.termStatus}; only Open terms accept changes.`
      : result.type === "student"
        ? "This student is not eligible for validation or is no longer active."
        : result.type === "missing_validation"
          ? "There is no validation record to correct."
          : result.type === "not_validated"
            ? "Only a currently validated student can be revoked."
            : result.type === "existing_validation"
              ? "A validation record already exists. Use the dedicated historical correction action; historical entry never overwrites an existing record."
              : result.type === "correction_term"
                ? "Historical correction is available only for closed terms. Use the ordinary update action while the term is open."
                : result.type === "stale_validation"
                  ? "This validation record changed since the register was loaded. Refresh the register and review the current state before saving."
                  : result.type === "correction_status"
                    ? "Historical correction is limited to not enrolled, exempt, or revoked records."
                    : "This student is already validated for this term.";
    return json(409, { ok: false, error: message });
  }
  return json(200, { ok: true });
}
