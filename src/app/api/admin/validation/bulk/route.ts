import { and, eq, inArray, isNull } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db } from "@/db";
import { academicTerms, studentApplications, studentTermValidations } from "@/db/schema";
import { csrfOk, requireAdminApi } from "@/lib/auth";
import { clientIp, readJsonObjectBounded, RequestBodyTooLargeError } from "@/lib/request";
import {
  mutateSemesterValidation,
  type ValidationMutationResult,
} from "@/lib/semester-validation-mutation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ELIGIBLE_STATUSES = ["approved", "printed", "claimed"] as const;

type BulkTarget = {
  id: number;
  applicationCode: string;
  studentIdNumber: string;
  firstName: string;
  middleName: string | null;
  lastName: string;
  suffix: string | null;
  // The application's current grade/strand — what a bulk update snapshots.
  gradeLevel: string;
  trackStrand: string | null;
  kind: "new" | "outdated";
  validationStatus: string;
  validationUpdatedAt: string | null;
};

function json(status: number, body: Record<string, unknown>) {
  return NextResponse.json(body, { status });
}

/**
 * Records a bulk update touches: eligible students who have no validation yet
 * ("new") and validated students whose snapshot no longer matches their
 * application grade/strand ("outdated").
 */
async function loadBulkTargets(termId: number): Promise<BulkTarget[]> {
  const rows = await db
    .select({ application: studentApplications, validation: studentTermValidations })
    .from(studentApplications)
    .leftJoin(
      studentTermValidations,
      and(
        eq(studentTermValidations.studentApplicationId, studentApplications.id),
        eq(studentTermValidations.academicTermId, termId),
      ),
    )
    .where(
      and(
        isNull(studentApplications.deletedAt),
        inArray(studentApplications.status, [...ELIGIBLE_STATUSES]),
      ),
    )
    .orderBy(studentApplications.lastName, studentApplications.firstName);

  const targets: BulkTarget[] = [];
  for (const { application, validation } of rows) {
    const base = {
      id: application.id,
      applicationCode: application.applicationCode,
      studentIdNumber: application.studentIdNumber,
      firstName: application.firstName,
      middleName: application.middleName,
      lastName: application.lastName,
      suffix: application.suffix,
      gradeLevel: application.gradeLevel,
      trackStrand: application.trackStrand,
    };
    if (!validation) {
      targets.push({ ...base, kind: "new", validationStatus: "not_yet_validated", validationUpdatedAt: null });
    } else if (
      validation.status === "validated" &&
      (validation.gradeLevelAtValidation !== application.gradeLevel ||
        (validation.trackStrandAtValidation ?? "") !== (application.trackStrand ?? ""))
    ) {
      targets.push({
        ...base,
        kind: "outdated",
        validationStatus: validation.status,
        validationUpdatedAt: validation.updatedAt.toISOString(),
      });
    }
  }
  return targets;
}

export async function GET(req: Request) {
  const { error } = await requireAdminApi();
  if (error) return error;

  const termId = Number(new URL(req.url).searchParams.get("termId"));
  if (!Number.isInteger(termId) || termId <= 0) return json(400, { ok: false, error: "Select an academic term." });
  const [term] = await db.select().from(academicTerms).where(eq(academicTerms.id, termId)).limit(1);
  if (!term) return json(404, { ok: false, error: "Academic term not found." });

  const targets = await loadBulkTargets(termId);
  return NextResponse.json(
    {
      ok: true,
      targets,
      fresh: targets.filter((target) => target.kind === "new").length,
      outdated: targets.filter((target) => target.kind === "outdated").length,
    },
    { headers: { "cache-control": "private, no-store" } },
  );
}

function failureMessage(result: ValidationMutationResult): string {
  if (result.status === 404) return "Academic term not found.";
  if (result.status === 409) {
    switch (result.type) {
      case "term":
        return `This term is ${result.termStatus}; only open terms accept changes.`;
      case "student":
        return "A student is no longer eligible for validation.";
      case "stale_validation":
        return "A record changed during the update; refresh the register and retry.";
      case "already_validated":
        return "A student was already validated.";
      case "missing_validation":
        return "A record to correct no longer exists.";
      default:
        return "A record could not be updated.";
    }
  }
  return "A record could not be updated.";
}

export async function POST(req: Request) {
  const { ctx, error } = await requireAdminApi();
  if (error) return error;
  if (!csrfOk(req, ctx.csrfToken)) return json(403, { ok: false, error: "Security validation failed." });

  let body: Record<string, unknown>;
  try {
    body = await readJsonObjectBounded(req, 4 * 1024);
  } catch (err) {
    return json(err instanceof RequestBodyTooLargeError ? 413 : 400, { ok: false, error: "Invalid request body." });
  }
  const termId = Number(body.termId);
  if (!Number.isInteger(termId) || termId <= 0) return json(400, { ok: false, error: "Select an academic term." });

  const [term] = await db.select().from(academicTerms).where(eq(academicTerms.id, termId)).limit(1);
  if (!term) return json(404, { ok: false, error: "Academic term not found." });
  if (term.status !== "open") return json(409, { ok: false, error: "Only open terms can be bulk-updated." });

  const targets = await loadBulkTargets(termId);
  const ip = clientIp(req);
  let created = 0;
  let refreshed = 0;
  let failed = 0;
  const messages = new Set<string>();
  for (const target of targets) {
    const result = await mutateSemesterValidation({
      applicationId: target.id,
      termId,
      action: target.kind === "new" ? "validated" : "correct",
      gradeLevel: target.gradeLevel,
      trackStrand: target.trackStrand ?? "",
      reason: "",
      physicalValidatedOn: null,
      expectedUpdatedAt: target.validationUpdatedAt,
      adminId: ctx.admin.id,
      ip,
    });
    if (result.status === 200) {
      if (target.kind === "new") created += 1;
      else refreshed += 1;
    } else {
      failed += 1;
      messages.add(failureMessage(result));
    }
  }

  return NextResponse.json({ ok: true, created, refreshed, failed, messages: [...messages] });
}
