import { and, eq, isNull } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db } from "@/db";
import {
  academicTerms,
  applicationChangeHistory,
  printBatchItems,
  printBatches,
  studentApplications,
  studentTermValidations,
} from "@/db/schema";
import { audit } from "@/lib/audit";
import { csrfOk, requireAdminApi } from "@/lib/auth";
import {
  clientIp,
  readJsonObjectBounded,
  RequestBodyTooLargeError,
} from "@/lib/request";
import { cleanText, hasErrors, validateApplicationFields } from "@/lib/validate";
import { isDuplicateEntry } from "@/lib/db-errors";
import { computePreviewRevision, deriveEffectiveProfile, validateEffectiveProfile } from "@/lib/preview-revision";
import { getTemplateConfig, normalizeTemplateSnapshot, templateSnapshot } from "@/lib/template";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function json(status: number, body: Record<string, unknown>) {
  return NextResponse.json(body, { status });
}

/** Read-only preview of a single application's card data and validation records.
 * Used only by the pre-print verification dialog. Admin-only, no mutations. */
export async function GET(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { ctx, error } = await requireAdminApi();
  if (error) return error;

  const { id: rawId } = await params;
  const id = Number.parseInt(rawId, 10);
  if (!Number.isInteger(id) || id <= 0) {
    return json(400, { ok: false, error: "Invalid application id." });
  }

  const url = new URL(req.url);
  const requestedGradeLevel = url.searchParams.get("gradeLevel") || undefined;
  const requestedTrackStrand = url.searchParams.get("trackStrand") || undefined;
  const expectedTemplateVersionRaw = url.searchParams.get("templateVersion");

  let expectedTemplateVersionNum: number | undefined;
  if (expectedTemplateVersionRaw === null || expectedTemplateVersionRaw === "") {
    return json(422, {
      ok: false,
      code: "invalid_template_version",
      error: "A template version is required to generate a card preview.",
    });
  }
  expectedTemplateVersionNum = Number.parseInt(expectedTemplateVersionRaw, 10);
  if (
    !Number.isFinite(expectedTemplateVersionNum) ||
    !Number.isInteger(expectedTemplateVersionNum) ||
    expectedTemplateVersionNum <= 0 ||
    !Number.isSafeInteger(expectedTemplateVersionNum)
  ) {
    return json(422, {
      ok: false,
      code: "invalid_template_version",
      error: "Template version must be a positive whole number.",
    });
  }

  const [app] = await db
    .select({
      id: studentApplications.id,
      applicationCode: studentApplications.applicationCode,
      studentIdNumber: studentApplications.studentIdNumber,
      firstName: studentApplications.firstName,
      middleName: studentApplications.middleName,
      lastName: studentApplications.lastName,
      suffix: studentApplications.suffix,
      gradeLevel: studentApplications.gradeLevel,
      trackStrand: studentApplications.trackStrand,
      emergencyContactName: studentApplications.emergencyContactName,
      emergencyContactPhone: studentApplications.emergencyContactPhone,
      address: studentApplications.address,
      studentSignatureDataUrl: studentApplications.studentSignatureDataUrl,
      photoStorageKey: studentApplications.photoStorageKey,
    })
    .from(studentApplications)
    .where(and(eq(studentApplications.id, id), isNull(studentApplications.deletedAt)))
    .limit(1);

  if (!app) {
    return json(404, { ok: false, error: "Application not found." });
  }

  const validationRows = await db
    .select({
      academicTermId: studentTermValidations.academicTermId,
      schoolYear: academicTerms.schoolYear,
      semester: academicTerms.semester,
      status: studentTermValidations.status,
      source: studentTermValidations.source,
      physicalValidatedOn: studentTermValidations.physicalValidatedOn,
      gradeLevelAtValidation: studentTermValidations.gradeLevelAtValidation,
      trackStrandAtValidation: studentTermValidations.trackStrandAtValidation,
    })
    .from(studentTermValidations)
    .innerJoin(academicTerms, eq(academicTerms.id, studentTermValidations.academicTermId))
    .where(eq(studentTermValidations.studentApplicationId, id));

  const { profile, valid, error: profileError } = validateEffectiveProfile({
    requestedGradeLevel,
    requestedTrackStrand,
    applicationGradeLevel: app.gradeLevel,
    applicationTrackStrand: app.trackStrand,
  });

  if (!valid) {
    return json(422, { ok: false, error: profileError });
  }

  const templateRow = await getTemplateConfig();
  if (templateRow.version !== expectedTemplateVersionNum) {
    return json(409, {
      ok: false,
      code: "template_version_mismatch",
      error:
        "The ID template changed after Batch Printing was opened. Refresh the Batch Printing page and reopen the confirmation dialog before continuing.",
    });
  }

  const template = normalizeTemplateSnapshot(templateSnapshot(templateRow));

  const revision = computePreviewRevision({
    applicationId: app.id,
    applicationCode: app.applicationCode,
    studentIdNumber: app.studentIdNumber,
    firstName: app.firstName,
    middleName: app.middleName,
    lastName: app.lastName,
    suffix: app.suffix,
    emergencyContactName: app.emergencyContactName,
    emergencyContactPhone: app.emergencyContactPhone,
    address: app.address,
    studentSignatureDataUrl: app.studentSignatureDataUrl,
    photoStorageKey: app.photoStorageKey,
    validations: validationRows,
    template: { ...template, version: templateRow.version },
    profile,
  });

  return json(200, {
    ok: true,
    application: app,
    validations: validationRows,
    revision,
  });
}

/** Administrator correction — permitted only before a record enters a print batch. */
export async function PATCH(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { ctx, error } = await requireAdminApi();
  if (error) return error;
  if (!csrfOk(req, ctx.csrfToken)) return json(403, { ok: false, error: "Security validation failed." });

  const { id: rawId } = await params;
  const id = Number.parseInt(rawId, 10);
  if (!Number.isInteger(id) || id <= 0) return json(400, { ok: false, error: "Invalid application id." });

  let body: Record<string, unknown>;
  try {
    body = await readJsonObjectBounded(req, 32 * 1024);
  } catch (error) {
    if (error instanceof RequestBodyTooLargeError) {
      return json(413, { ok: false, error: "Application update is too large." });
    }
    return json(400, { ok: false, error: "Malformed request." });
  }

  const { values, errors } = validateApplicationFields({ ...body, consent: true });
  delete errors.consent;
  if (hasErrors(errors)) {
    return json(422, { ok: false, error: "Please correct the highlighted fields.", errors });
  }
  const reason = cleanText(body.reason);
  if (reason.length < 8 || reason.length > 500) {
    return json(422, { ok: false, error: "A correction reason of 8 to 500 characters is required." });
  }

  const ip = clientIp(req);
  try {
    const result = await db.transaction(async (tx) => {
      const rows = await tx
        .select()
        .from(studentApplications)
        .where(and(eq(studentApplications.id, id), isNull(studentApplications.deletedAt)))
        .for("update")
        .limit(1);
      const app = rows[0];
      if (!app) return { status: 404 as const };
      if (app.status !== "pending" && app.status !== "rejected" && app.status !== "approved") {
        return { status: 409 as const, currentStatus: app.status, batchCode: null };
      }

      const batchRows = await tx
        .select({ batchCode: printBatches.batchCode })
        .from(printBatchItems)
        .innerJoin(printBatches, eq(printBatches.id, printBatchItems.batchId))
        .where(eq(printBatchItems.applicationId, id))
        .limit(1);
      if (batchRows.length > 0) {
        return { status: 409 as const, currentStatus: app.status, batchCode: batchRows[0].batchCode };
      }

      const mutable = {
        studentIdNumber: values.studentIdNumber,
        firstName: values.firstName,
        middleName: values.middleName,
        lastName: values.lastName,
        suffix: values.suffix,
        address: values.address,
        gradeLevel: values.gradeLevel,
        trackStrand: values.trackStrand,
        email: values.email,
        contactNumber: values.contactNumber,
        emergencyContactName: values.emergencyContactName,
        emergencyContactPhone: values.emergencyContactPhone,
      };
      const before: Record<string, unknown> = {};
      const after: Record<string, unknown> = {};
      for (const [key, nextValue] of Object.entries(mutable)) {
        const previousValue = app[key as keyof typeof mutable];
        if (previousValue !== nextValue) {
          before[key] = previousValue;
          after[key] = nextValue;
        }
      }
      if (Object.keys(after).length === 0) return { status: 422 as const };

      const nextStatus = app.status === "approved" ? "pending" : app.status;
      await tx
        .update(studentApplications)
        .set({
          ...mutable,
          status: nextStatus,
          ...(app.status === "approved"
            ? { reviewedByAdminId: null, reviewedAt: null, approvedAt: null, rejectionReason: null }
            : {}),
          updatedAt: new Date(),
        })
        .where(eq(studentApplications.id, id));

      await tx.insert(applicationChangeHistory).values({
        studentApplicationId: id,
        adminUserId: ctx.admin.id,
        changeType: "details",
        reason,
        beforeDataJson: before,
        afterDataJson: after,
      });
      await audit({
        adminId: ctx.admin.id,
        action: "application.corrected",
        entityType: "application",
        entityId: id,
        metadata: {
          code: app.applicationCode,
          reason,
          fieldsChanged: Object.keys(after),
          before,
          after,
          previousStatus: app.status,
          newStatus: nextStatus,
        },
        ip,
      }, tx);
      return { status: 200 as const, newStatus: nextStatus };
    });
    if (result.status === 404) return json(404, { ok: false, error: "Application not found." });
    if (result.status === 422) return json(422, { ok: false, error: "No application details were changed." });
    if (result.status === 409) {
      const explanation = result.batchCode
        ? `This application is already reserved in print batch ${result.batchCode}; its identity cannot be changed.`
        : `Records with status "${result.currentStatus}" can no longer be corrected.`;
      return json(409, {
        ok: false, error: explanation,
      });
    }
    return json(200, { ok: true, status: result.newStatus });
  } catch (err) {
    if (isDuplicateEntry(err)) {
      return json(409, {
        ok: false,
        error: "Another application already uses this Student ID/LRN or email address.",
      });
    }
    throw err;
  }

}

/** Soft delete — claimed records are protected; audit history is preserved. */
export async function DELETE(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { ctx, error } = await requireAdminApi();
  if (error) return error;
  if (!csrfOk(req, ctx.csrfToken)) return json(403, { ok: false, error: "Security validation failed." });

  const { id: rawId } = await params;
  const id = Number.parseInt(rawId, 10);
  if (!Number.isInteger(id) || id <= 0) return json(400, { ok: false, error: "Invalid application id." });

  const result = await db.transaction(async (tx) => {
    const rows = await tx
      .select()
      .from(studentApplications)
      .where(and(eq(studentApplications.id, id), isNull(studentApplications.deletedAt)))
      .for("update")
      .limit(1);
    const app = rows[0];
    if (!app) return { status: 404 as const };
    if (app.status === "claimed") return { status: 409 as const };
    const batchItems = await tx
      .select({ id: printBatchItems.id })
      .from(printBatchItems)
      .where(eq(printBatchItems.applicationId, id))
      .limit(1);
    if (batchItems.length > 0) return { status: 409 as const, reason: "batched" as const };

    await tx
      .update(studentApplications)
      .set({ deletedAt: new Date(), updatedAt: new Date() })
      .where(eq(studentApplications.id, id));

    await audit({
      adminId: ctx.admin.id,
      action: "application.deleted",
      entityType: "application",
      entityId: id,
      metadata: { code: app.applicationCode, priorStatus: app.status },
      ip: clientIp(req),
    }, tx);
    return { status: 200 as const };
  });

  if (result.status === 404) return json(404, { ok: false, error: "Application not found." });
  if (result.status === 409) {
    return json(409, {
      ok: false,
      error: "Records in a print batch or already claimed cannot be deleted. Preserve the issuance history and contact an administrator if a correction is needed.",
    });
  }
  return json(200, { ok: true });
}
