import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import { db } from "@/db";
import {
  academicTerms,
  printBatchItems,
  printBatches,
  studentApplications,
  studentTermValidations,
} from "@/db/schema";
import { audit } from "@/lib/audit";
import { newBatchCode } from "@/lib/crypto";
import { computePreviewRevision } from "@/lib/preview-revision";
import { createPrintCardSnapshot, type ConfirmedValidationSnapshot } from "@/lib/id-card-snapshot";
import type { IssuanceAcademicProfile } from "@/lib/issuance-profile";
import { getTemplateConfigForUpdate, normalizeTemplateSnapshot, templateSnapshot } from "@/lib/template";

export async function createBatch(
  ids: number[],
  profiles: Map<number, IssuanceAcademicProfile>,
  previewRevisions: Map<number, string>,
  expectedTemplateVersion: number,
  adminId: number,
  ip: string | null,
) {
  return db.transaction(async (tx) => {
    const rows = await tx
      .select()
      .from(studentApplications)
      .where(and(inArray(studentApplications.id, ids), isNull(studentApplications.deletedAt)))
      .orderBy(asc(studentApplications.id))
      .for("update");

    if (rows.length !== ids.length) {
      return { error: "Some selected applications no longer exist. Refresh the list and try again.", code: "records_missing" };
    }
    const notApproved = rows.filter((r) => r.status !== "approved");
    if (notApproved.length > 0) {
      return {
        error: `Only approved records can be printed. Not eligible: ${notApproved
          .map((r) => r.applicationCode)
          .slice(0, 5)
          .join(", ")}${notApproved.length > 5 ? "…" : ""}.`,
        code: "not_approved",
      };
    }

    const alreadyPrinted = await tx
      .select({ applicationId: printBatchItems.applicationId })
      .from(printBatchItems)
      .where(inArray(printBatchItems.applicationId, ids));
    if (alreadyPrinted.length > 0) {
      return { error: "One or more records were already printed in a previous batch.", code: "already_printed" };
    }

    const template = await getTemplateConfigForUpdate(tx);
    if (template.version !== expectedTemplateVersion) {
      return {
        error:
          "The ID template changed after Batch Printing was opened. Refresh the Batch Printing page and reopen the confirmation dialog before continuing.",
        code: "template_version_mismatch",
      };
    }

    const validationRows = await tx
      .select({
        applicationId: studentTermValidations.studentApplicationId,
        academicTermId: academicTerms.id,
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
      .where(inArray(studentTermValidations.studentApplicationId, ids));
    const validationsByApplication = new Map<number, typeof validationRows>();
    for (const validation of validationRows) {
      const current = validationsByApplication.get(validation.applicationId) ?? [];
      current.push(validation);
      validationsByApplication.set(validation.applicationId, current);
    }

    // Preview revision consistency check — must pass before any batch record is written.
    const normalizedTemplate = normalizeTemplateSnapshot(templateSnapshot(template));
    const staleCodes: string[] = [];
    for (const r of rows) {
      const submittedRevision = previewRevisions.get(r.id);
      const expectedRevision = computePreviewRevision({
        applicationId: r.id,
        applicationCode: r.applicationCode,
        studentIdNumber: r.studentIdNumber,
        firstName: r.firstName,
        middleName: r.middleName,
        lastName: r.lastName,
        suffix: r.suffix,
        emergencyContactName: r.emergencyContactName,
        emergencyContactPhone: r.emergencyContactPhone,
        address: r.address,
        studentSignatureDataUrl: r.studentSignatureDataUrl,
        photoStorageKey: r.photoStorageKey,
        validations: (validationsByApplication.get(r.id) ?? []).map((v) => ({
          academicTermId: v.academicTermId,
          schoolYear: v.schoolYear,
          semester: v.semester,
          status: v.status,
          source: v.source,
          physicalValidatedOn: v.physicalValidatedOn,
          gradeLevelAtValidation: v.gradeLevelAtValidation,
          trackStrandAtValidation: v.trackStrandAtValidation,
        })),
        template: { ...normalizedTemplate, version: template.version },
        profile: profiles.get(r.id)!,
      });
      if (submittedRevision !== expectedRevision) {
        staleCodes.push(r.applicationCode);
      }
    }
    if (staleCodes.length > 0) {
      return {
        error: `One or more records changed after preview. Please refresh and re-review: ${staleCodes.slice(0, 5).join(", ")}${staleCodes.length > 5 ? "…" : ""}`,
        staleApplicationCodes: staleCodes,
        code: "preview_stale",
      };
    }

    const batchCode = newBatchCode();
    const batchRows = await tx
      .insert(printBatches)
      .values({
        batchCode,
        createdByAdminId: adminId,
        templateVersion: template.version,
        templateSnapshot: templateSnapshot(template),
        cardCount: rows.length,
        printedAt: null,
      })
      .$returningId();
    const batch = batchRows[0];

    const items = rows.map((r) => {
      const profile = profiles.get(r.id);
      if (!profile) throw new Error(`Missing confirmed issuance profile for application ${r.id}.`);
      const validations: ConfirmedValidationSnapshot[] = (validationsByApplication.get(r.id) ?? [])
        .map(({ applicationId: _applicationId, ...validation }) => validation);
      return {
        batchId: batch.id,
        applicationId: r.id,
        templateVersion: template.version,
        cardSnapshot: createPrintCardSnapshot(
          r,
          profile,
          validations,
          adminId,
          new Date(),
        ),
      };
    });
    await tx.insert(printBatchItems).values(items);

    await audit(
      {
        adminId,
        action: "batch.created",
        entityType: "print_batch",
        entityId: batch.id,
        metadata: {
          batchCode,
          cardCount: rows.length,
          templateVersion: template.version,
          academicProfilesConfirmed: true,
        },
        ip,
      },
      tx,
    );

    return { batchId: batch.id };
  });
}
