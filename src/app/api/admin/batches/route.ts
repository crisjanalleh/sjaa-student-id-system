import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db } from "@/db";
import {
  academicTerms,
  printBatchItems,
  printBatches,
  studentApplications,
  studentTermValidations,
} from "@/db/schema";
import { audit } from "@/lib/audit";
import { csrfOk, requireAdminApi } from "@/lib/auth";
import { newBatchCode } from "@/lib/crypto";
import { computePreviewRevision } from "@/lib/preview-revision";
import { createPrintCardSnapshot, type ConfirmedValidationSnapshot } from "@/lib/id-card-snapshot";
import { isValidIssuanceAcademicProfile, type IssuanceAcademicProfile } from "@/lib/issuance-profile";
import {
  clientIp,
  readJsonObjectBounded,
  RequestBodyTooLargeError,
} from "@/lib/request";
import { getTemplateConfig, getTemplateConfigForUpdate, normalizeTemplateSnapshot, templateSnapshot } from "@/lib/template";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function json(status: number, body: Record<string, unknown>) {
  return NextResponse.json(body, { status });
}

/**
 * Transaction-backed batch print engine.
 *  1. Validate the selected ids;
 *  2. lock the rows (SELECT … FOR UPDATE) so two admin sessions cannot print
 *     the same approved record concurrently;
 *  3. re-verify every record is STILL approved inside the lock;
 *  4. capture the template version, card data, and validation snapshots;
 *  5. create the batch + items atomically;
 *  6. leave applications approved until an administrator confirms printing.
 *
 * Reprint safety: print_batch_items.application_id is UNIQUE, and the status
 * re-check rejects anything that is no longer `approved` — a page refresh can
 * never print a record twice.
 */
export async function POST(req: Request) {
  const { ctx, error } = await requireAdminApi();
  if (error) return error;
  if (!csrfOk(req, ctx.csrfToken)) return json(403, { ok: false, error: "Security validation failed." });

  let body: Record<string, unknown>;
  try {
    body = await readJsonObjectBounded(req, 32 * 1024);
  } catch (error) {
    if (error instanceof RequestBodyTooLargeError) {
      return json(413, { ok: false, error: "Batch request is too large." });
    }
    return json(400, { ok: false, error: "Malformed request." });
  }

  const idsRaw = Array.isArray(body.ids) ? body.ids : [];
  if (idsRaw.length > 100) {
    return json(422, { ok: false, error: "A single batch may contain at most 100 records." });
  }
  if (!idsRaw.every((value) => typeof value === "number" && Number.isSafeInteger(value) && value > 0)) {
    return json(422, { ok: false, error: "Each selected application must have a valid record ID. Refresh the list and try again." });
  }
  const ids = [...new Set(idsRaw as number[])].sort((a, b) => a - b);
  if (ids.length === 0) return json(422, { ok: false, error: "Select at least one approved application." });
  if (ids.length > 100) return json(422, { ok: false, error: "A single batch may contain at most 100 records." });
  if (body.profilesConfirmed !== true || !Array.isArray(body.profiles) || body.profiles.length !== ids.length) {
    return json(422, { ok: false, error: "Confirm the current academic profile for every selected student." });
  }
  const profiles = new Map<number, IssuanceAcademicProfile>();
  for (const rawProfile of body.profiles) {
    if (!rawProfile || typeof rawProfile !== "object" || Array.isArray(rawProfile)) {
      return json(422, { ok: false, error: "Each student needs a valid confirmed academic profile." });
    }
    const profile = rawProfile as Record<string, unknown>;
    if (
      typeof profile.applicationId !== "number" ||
      !Number.isSafeInteger(profile.applicationId) ||
      !ids.includes(profile.applicationId) ||
      typeof profile.gradeLevel !== "string" ||
      !(profile.trackStrand === null || typeof profile.trackStrand === "string")
    ) {
      return json(422, { ok: false, error: "Each student needs a valid confirmed academic profile." });
    }
    const academicProfile = {
      gradeLevel: profile.gradeLevel,
      trackStrand: profile.trackStrand,
    };
    if (!isValidIssuanceAcademicProfile(academicProfile) || profiles.has(profile.applicationId)) {
      return json(422, { ok: false, error: "Select a valid grade and strand for every student." });
    }
    profiles.set(profile.applicationId, academicProfile);
  }
  if (profiles.size !== ids.length) {
    return json(422, { ok: false, error: "Confirm the current academic profile for every selected student." });
  }

  const previewRevisionsRaw = body.previewRevisions;
  if (!previewRevisionsRaw || typeof previewRevisionsRaw !== "object" || Array.isArray(previewRevisionsRaw)) {
    return json(422, { ok: false, error: "Preview revisions are required for every selected student." });
  }
  const previewRevisions = new Map<number, string>();
  for (const id of ids) {
    const revision = (previewRevisionsRaw as Record<string, unknown>)[String(id)];
    if (typeof revision !== "string" || revision.length === 0) {
      return json(422, {
        ok: false,
        error: "Missing preview revision for one or more students. Refresh the preview and try again.",
      });
    }
    previewRevisions.set(id, revision);
  }

  const expectedTemplateVersionRaw = body.templateVersion;
  let expectedTemplateVersion: number;
  if (
    typeof expectedTemplateVersionRaw !== "number" ||
    !Number.isInteger(expectedTemplateVersionRaw) ||
    expectedTemplateVersionRaw <= 0 ||
    !Number.isSafeInteger(expectedTemplateVersionRaw)
  ) {
    return json(422, {
      ok: false,
      code: "invalid_template_version",
      error: "Template version must be a positive whole number.",
    });
  }
  expectedTemplateVersion = expectedTemplateVersionRaw;

  const ip = clientIp(req);

  // Deadlocks / lock timeouts are expected when admins create batches at the same time; retry briefly.
  let txResult: Awaited<ReturnType<typeof createBatch>>;
  try {
    txResult = await withRetry(() => createBatch(ids, profiles, previewRevisions, expectedTemplateVersion, ctx.admin.id, ip));
  } catch (caught) {
    console.error("batch creation failed", caught);
    return json(503, { ok: false, error: "The database was busy and the batch was not created. Nothing was changed. Please try again." });
  }

  if ("error" in txResult) {
    return json(409, {
      ok: false,
      error: txResult.error,
      staleApplicationCodes: txResult.staleApplicationCodes,
      code: txResult.code,
    });
  }

  return json(201, {
    ok: true,
    batchId: txResult.batchId,
  });
}

async function withRetry<T>(run: () => Promise<T>, attempts = 3): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await run();
    } catch (caught) {
      const code = (caught as { code?: string; cause?: { code?: string } })?.code ?? (caught as { cause?: { code?: string } })?.cause?.code;
      const transient = code === "ER_LOCK_DEADLOCK" || code === "ER_LOCK_WAIT_TIMEOUT";
      if (!transient || attempt >= attempts) throw caught;
      await new Promise((resolve) => setTimeout(resolve, 150 * attempt));
    }
  }
}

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
