import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import {
  academicTerms,
  studentApplications,
  studentTermValidations,
} from "@/db/schema";
import { audit } from "@/lib/audit";
import {
  canCorrectHistoricalValidation,
  isEligibleForTermValidation,
  validationMutationTarget,
  validationVersionMatches,
  type TermValidationStatus,
  type ValidationAction,
} from "@/lib/semester-validation";

export type ValidationMutationAction =
  ValidationAction | "historical_validated" | "historical_correction";

type MutationInput = {
  applicationId: number;
  termId: number;
  action: ValidationMutationAction;
  gradeLevel: string;
  trackStrand: string;
  reason: string;
  physicalValidatedOn: string | null;
  expectedUpdatedAt: string | null;
  adminId: number;
  ip: string;
};

export type ValidationMutationResult =
  | { status: 200 }
  | { status: 404 }
  | {
      status: 409;
      type:
        | "term"
        | "correction_term"
        | "student"
        | "existing_validation"
        | "missing_validation"
        | "stale_validation"
        | "correction_status"
        | "not_validated"
        | "already_validated";
      termStatus?: string;
    };

export async function mutateSemesterValidation(
  input: MutationInput,
): Promise<ValidationMutationResult> {
  const {
    applicationId,
    termId,
    action,
    gradeLevel,
    trackStrand,
    reason,
    physicalValidatedOn,
    expectedUpdatedAt,
    adminId,
    ip,
  } = input;
  const isHistoricalEntry = action === "historical_validated";
  const isHistoricalCorrection = action === "historical_correction";
  const isHistorical = isHistoricalEntry || isHistoricalCorrection;

  return db.transaction(async (tx) => {
    const [term] = await tx.select().from(academicTerms)
      .where(eq(academicTerms.id, termId)).for("update").limit(1);
    if (!term) return { status: 404 as const };
    if (!isHistorical && term.status !== "open") {
      return { status: 409 as const, type: "term" as const, termStatus: term.status };
    }
    if (isHistoricalCorrection && term.status !== "closed") {
      return { status: 409 as const, type: "correction_term" as const };
    }

    const [app] = await tx.select().from(studentApplications)
      .where(eq(studentApplications.id, applicationId))
      .for("update")
      .limit(1);
    if (!app || !isEligibleForTermValidation(app.status, app.deletedAt)) {
      return { status: 409 as const, type: "student" as const };
    }

    const [current] = await tx.select().from(studentTermValidations)
      .where(and(
        eq(studentTermValidations.studentApplicationId, applicationId),
        eq(studentTermValidations.academicTermId, termId),
      ))
      .for("update")
      .limit(1);

    const previousStatus = current?.status ?? null;
    if (isHistoricalEntry && current) return { status: 409 as const, type: "existing_validation" as const };
    if (isHistoricalCorrection && !current) return { status: 409 as const, type: "missing_validation" as const };
    if (
      isHistoricalCorrection &&
      current &&
      current.updatedAt.toISOString() !== expectedUpdatedAt
    ) {
      return { status: 409 as const, type: "stale_validation" as const };
    }
    if (
      !isHistoricalCorrection &&
      !validationVersionMatches(current?.updatedAt ?? null, expectedUpdatedAt)
    ) {
      return { status: 409 as const, type: "stale_validation" as const };
    }
    if (isHistoricalCorrection && !canCorrectHistoricalValidation(term.status, current?.status ?? null)) {
      return { status: 409 as const, type: "correction_status" as const };
    }
    const mutation = isHistorical
      ? null
      : validationMutationTarget(
          action as ValidationAction,
          (current?.status ?? null) as TermValidationStatus | null,
        );
    if (mutation && !mutation.ok) return { status: 409 as const, type: mutation.reason };
    const nextStatus = isHistorical ? "validated" : mutation!.nextStatus;
    const now = new Date();
    const validatedAt = nextStatus === "validated"
      ? (action === "correct" ? current?.validatedAt ?? null : now)
      : null;
    const validatedByAdminId = nextStatus === "validated"
      ? (action === "correct" ? current?.validatedByAdminId ?? null : adminId)
      : null;
    const source = isHistorical
      ? "physical_id_stamp"
      : action === "correct" || (current && nextStatus !== "validated")
        ? current?.source ?? "digital"
        : "digital";
    const nextPhysicalValidatedOn = isHistorical
      ? physicalValidatedOn
      : action === "correct" || (current && nextStatus !== "validated")
        ? current?.physicalValidatedOn ?? null
        : null;
    const nextReason = isHistorical || (action === "correct" && current?.source === "physical_id_stamp")
      ? reason
      : nextStatus === "validated"
        ? null
        : reason;
    const values = {
      status: nextStatus as "validated" | "not_enrolled" | "exempt" | "revoked",
      gradeLevelAtValidation: gradeLevel,
      trackStrandAtValidation: trackStrand || null,
      validatedAt,
      validatedByAdminId,
      reason: nextReason,
      source,
      physicalValidatedOn: nextPhysicalValidatedOn,
      updatedAt: now,
    };

    if (current) {
      await tx.update(studentTermValidations).set(values)
        .where(eq(studentTermValidations.id, current.id));
    } else {
      await tx.insert(studentTermValidations).values({
        studentApplicationId: applicationId,
        academicTermId: termId,
        ...values,
      });
    }

    const auditAction = isHistoricalCorrection
      ? "semester_validation.historical_corrected"
      : isHistoricalEntry
        ? "semester_validation.historical_backfilled"
        : action === "revoked"
          ? "semester_validation.revoked"
          : current || action === "correct"
            ? "semester_validation.changed"
            : "semester_validation.recorded";
    await audit({
      adminId,
      action: auditAction,
      entityType: "application",
      entityId: applicationId,
      metadata: {
        code: app.applicationCode,
        termId,
        schoolYear: term.schoolYear,
        semester: term.semester,
        previousStatus: previousStatus ?? "not_yet_validated",
        newStatus: nextStatus,
        previousState: current
          ? {
              status: current.status,
              gradeLevel: current.gradeLevelAtValidation,
              trackStrand: current.trackStrandAtValidation,
              source: current.source,
              physicalValidatedOn: current.physicalValidatedOn,
              reason: current.reason,
              validatedAt: current.validatedAt?.toISOString() ?? null,
              validatedByAdminId: current.validatedByAdminId,
              createdAt: current.createdAt.toISOString(),
              updatedAt: current.updatedAt.toISOString(),
            }
          : null,
        newState: {
          status: nextStatus,
          gradeLevel,
          trackStrand: trackStrand || null,
          source,
          physicalValidatedOn: nextPhysicalValidatedOn,
          validatedAt: validatedAt?.toISOString() ?? null,
          validatedByAdminId,
          reason: nextReason,
          updatedAt: now.toISOString(),
        },
        gradeLevel,
        trackStrand: trackStrand || null,
        reason: reason || null,
        source,
        physicalValidatedOn: nextPhysicalValidatedOn,
        physicalStampVerified: isHistorical,
      },
      ip,
    }, tx);
    return { status: 200 as const };
  });
}
