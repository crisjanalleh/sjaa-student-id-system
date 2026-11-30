import { and, eq, isNull } from "drizzle-orm";
import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { db } from "@/db";
import {
  applicationChangeHistory,
  printBatchItems,
  printBatches,
  studentApplications,
  type StudentApplication,
} from "@/db/schema";
import { audit } from "@/lib/audit";
import { csrfOk, requireAdminApi } from "@/lib/auth";
import { IntakeBusyError, withIntakeSlot } from "@/lib/intake-gate";
import { PhotoError, deletePhoto, processStudentPhoto, readPhoto } from "@/lib/photos";
import { cleanText } from "@/lib/validate";
import {
  clientIp,
  readFormDataBounded,
  RequestBodyTooLargeError,
  serviceUnavailable,
} from "@/lib/request";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function json(status: number, body: Record<string, unknown>) {
  return NextResponse.json(body, { status });
}

type PhotoCorrectionResult =
  | { status: 404 }
  | { status: 409; currentStatus: string; batchCode: string | null }
  | { status: 200; app: StudentApplication; newStatus: "pending" };

/**
 * Authenticated photo stream. Photos live outside the public web root under
 * random opaque keys; this endpoint is the ONLY way to view them, and it
 * requires an admin session. Cache is disabled to avoid leaking into
 * shared/browser caches.
 */
export async function GET(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { ctx, error } = await requireAdminApi();
  if (error) return error;
  void ctx;

  const { id: rawId } = await params;
  const id = Number.parseInt(rawId, 10);
  if (!Number.isInteger(id) || id <= 0) return json(400, { ok: false, error: "Invalid application id." });

  const rows = await db
    .select({ photoStorageKey: studentApplications.photoStorageKey })
    .from(studentApplications)
    .where(and(eq(studentApplications.id, id), isNull(studentApplications.deletedAt)))
    .limit(1);
  const key = rows[0]?.photoStorageKey;
  if (!key) return json(404, { ok: false, error: "No photo on file." });

  try {
    const buffer = await readPhoto(key);
    return new Response(new Uint8Array(buffer), {
      status: 200,
      headers: {
        "content-type": "image/jpeg",
        "content-length": String(buffer.length),
        "cache-control": "private, no-store",
        "x-content-type-options": "nosniff",
        "content-disposition": "inline",
      },
    });
  } catch (err) {
    if (
      typeof err === "object" &&
      err !== null &&
      "code" in err &&
      err.code === "ENOENT"
    ) {
      return json(404, { ok: false, error: "Photo file not found." });
    }
    console.error(
      "Student photo could not be read:",
      err instanceof Error ? err.message : err,
    );
    return json(500, { ok: false, error: "The photo could not be loaded. Please try again or contact the system administrator." });
  }
}

/**
 * Administrator photo correction is permitted before print reservation only.
 * The replacement always returns the record to Pending for fresh review.
 */
class IntakeBodyError extends Error {
  constructor(public status: number, public message: string) {
    super(message);
    this.name = "IntakeBodyError";
  }
}

export async function PUT(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { ctx, error } = await requireAdminApi();
  if (error) return error;
  if (!csrfOk(req, ctx.csrfToken)) return json(403, { ok: false, error: "Security validation failed." });

  const { id: rawId } = await params;
  const id = Number.parseInt(rawId, 10);
  if (!Number.isInteger(id) || id <= 0) return json(400, { ok: false, error: "Invalid application id." });

  let processed!: { storageKey: string; bytes: number };
  let reason = "";
  try {
    const result = await withIntakeSlot(async () => {
      // Bounded request parsing happens inside the permit so a request waiting
      // for image-processing capacity never retains a parsed multipart body.
      const formData = await readFormDataBounded(req, 7 * 1024 * 1024);
      const photo = formData.get("photo");
      reason = cleanText(formData.get("reason"));
      if (reason.length < 8 || reason.length > 500) {
        throw new IntakeBodyError(422, "A correction reason of 8 to 500 characters is required.");
      }
      if (!(photo instanceof File) || photo.size === 0) {
        throw new IntakeBodyError(422, "A replacement photo file is required.");
      }
      if (photo.size > 5 * 1024 * 1024) {
        throw new IntakeBodyError(413, "Replacement photo must be 5 MB or smaller.");
      }
      const buffer = Buffer.from(await photo.arrayBuffer());
      return processStudentPhoto({ buffer, byteLength: buffer.length });
    }, { signal: req.signal });
    processed = result;
  } catch (err) {
    if (err instanceof IntakeBusyError) {
      return serviceUnavailable("The image processor is busy right now. Please try again in a few seconds.");
    }
    if (err instanceof IntakeBodyError) {
      return json(err.status, { ok: false, error: err.message });
    }
    if (err instanceof RequestBodyTooLargeError) {
      return json(413, { ok: false, error: "The request is too large. Replacement photos must be 5 MB or smaller." });
    }
    if (err instanceof PhotoError) return json(err.status, { ok: false, error: err.message });
    return json(422, { ok: false, error: "The photo could not be processed." });
  }

  const ip = clientIp(req);
  let result: PhotoCorrectionResult;
  try {
    result = await db.transaction(async (tx) => {
      const rows = await tx
        .select()
        .from(studentApplications)
        .where(and(eq(studentApplications.id, id), isNull(studentApplications.deletedAt)))
        .for("update")
        .limit(1);
      const app = rows[0];
      if (!app) return { status: 404 as const };

      const batches = await tx.select({ batchCode: printBatches.batchCode })
        .from(printBatchItems)
        .innerJoin(printBatches, eq(printBatches.id, printBatchItems.batchId))
        .where(eq(printBatchItems.applicationId, id))
        .limit(1);
      if (batches.length) return { status: 409 as const, currentStatus: app.status, batchCode: batches[0].batchCode };
      if (!["pending", "rejected", "approved"].includes(app.status)) {
        return { status: 409 as const, currentStatus: app.status, batchCode: null };
      }

      const newBytes = await readPhoto(processed.storageKey);
      const newHash = createHash("sha256").update(newBytes).digest("hex");
      let oldHash: string | null = null;
      if (app.photoStorageKey) {
        try {
          oldHash = createHash("sha256").update(await readPhoto(app.photoStorageKey)).digest("hex");
        } catch (readError) {
          if (!(typeof readError === "object" && readError !== null && "code" in readError && readError.code === "ENOENT")) {
            throw readError;
          }
        }
      }

      await tx.update(studentApplications)
        .set({
          photoStorageKey: processed.storageKey,
          status: "pending",
          rejectionReason: null,
          reviewedByAdminId: null,
          reviewedAt: null,
          approvedAt: null,
          updatedAt: new Date(),
        })
        .where(eq(studentApplications.id, id));
      await tx.insert(applicationChangeHistory).values({
        studentApplicationId: app.id,
        adminUserId: ctx.admin.id,
        changeType: "photo",
        reason,
        beforeDataJson: { photoSha256: oldHash },
        afterDataJson: { photoSha256: newHash, byteSize: newBytes.length },
      });
      await audit({
        adminId: ctx.admin.id,
        action: "application.photo_replaced",
        entityType: "application",
        entityId: app.id,
        metadata: {
          code: app.applicationCode,
          reason,
          previousStatus: app.status,
          newStatus: "pending",
          previousPhotoSha256: oldHash,
          photoSha256: newHash,
        },
        ip,
      }, tx);
      return { status: 200 as const, app, newStatus: "pending" as const };
    });
  } catch (err) {
    let cleanupFailed = false;
    try {
      await deletePhoto(processed.storageKey);
    } catch (cleanupError) {
      cleanupFailed = true;
      console.error("New student photo cleanup failed after correction error:", cleanupError instanceof Error ? cleanupError.message : cleanupError);
    }
    console.error("Student photo correction transaction failed:", err instanceof Error ? err.message : err);
    return json(500, {
      ok: false,
      error: cleanupFailed
        ? "The correction was not saved and the uploaded image could not be cleaned up. Contact the system administrator."
        : "The correction could not be saved. No application changes were committed; please try again.",
    });
  }

  async function cleanupNewPhoto(): Promise<string | null> {
    try {
      await deletePhoto(processed.storageKey);
      return null;
    } catch (cleanupError) {
      console.error("Uncommitted student photo cleanup failed:", cleanupError instanceof Error ? cleanupError.message : cleanupError);
      return " The uncommitted upload could not be removed; contact the system administrator.";
    }
  }

  if (result.status === 404) {
    const cleanupWarning = await cleanupNewPhoto();
    return json(404, { ok: false, error: `Application not found.${cleanupWarning || ""}` });
  }
  if (result.status === 409) {
    const cleanupWarning = await cleanupNewPhoto();
    const explanation = result.batchCode
      ? `This application is already reserved in print batch ${result.batchCode}.`
      : `Photos cannot be corrected for a record with status "${result.currentStatus}".`;
    return json(409, {
      ok: false,
      error: `${explanation}${cleanupWarning || ""}`,
    });
  }

  // Remove the old file only after the transaction commits.
  let warning: string | null = null;
  try {
    await deletePhoto(result.app.photoStorageKey);
  } catch (err) {
    console.error(
      "Previous student photo cleanup failed:",
      err instanceof Error ? err.message : err,
    );
    warning = "The replacement was saved, but the previous photo could not be removed. Contact the system administrator.";
  }
  return json(200, { ok: true, status: result.newStatus, warning });
}
