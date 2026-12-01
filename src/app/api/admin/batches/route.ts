import { NextResponse } from "next/server";
import { csrfOk, requireAdminApi } from "@/lib/auth";
import { createBatch } from "@/lib/batch-creation";
import { isValidIssuanceAcademicProfile, type IssuanceAcademicProfile } from "@/lib/issuance-profile";
import { parsePreviewRevisions } from "@/lib/preview-revision";
import {
  clientIp,
  readJsonObjectBounded,
  RequestBodyTooLargeError,
} from "@/lib/request";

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

  const previewResult = parsePreviewRevisions(ids, body.previewRevisions);
  if (!previewResult.ok) {
    return json(422, { ok: false, error: previewResult.error });
  }
  const previewRevisions = previewResult.revisions;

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
