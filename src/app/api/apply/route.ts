import { and, eq, isNull, or } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db } from "@/db";
import { studentApplications } from "@/db/schema";
import { audit } from "@/lib/audit";
import { config } from "@/lib/config";
import { hashIp, newApplicationCode } from "@/lib/crypto";
import { IntakeBusyError, withIntakeSlot } from "@/lib/intake-gate";
import { csrfOk, getFormContext } from "@/lib/auth";
import { PhotoError, deletePhoto, processStudentPhoto } from "@/lib/photos";
import { maybeCleanupRateLimits, rateLimitHit, rateLimitPeek } from "@/lib/rate-limit";
import {
  clientIp,
  hasClientIdentity,
  readFormDataBounded,
  RequestBodyTooLargeError,
  serviceUnavailable,
  tooManyRequests,
} from "@/lib/request";
import { hasErrors, validateApplicationFields, type FieldErrors } from "@/lib/validate";
import { duplicateEntryMessage, isDuplicateEntry } from "@/lib/db-errors";
import { formatDateTime } from "@/lib/format";
import { processStudentSignature, StudentSignatureError } from "@/lib/student-signature";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const DUPLICATE_MESSAGE =
  "Some details have already been submitted. Review the highlighted fields; if you believe this is an error, contact the administration office.";

type ValidatedValues = ReturnType<typeof validateApplicationFields>["values"];

function json(status: number, body: Record<string, unknown>) {
  return NextResponse.json(body, { status });
}

// Standard 503 capacity response shared by intake-gated routes: Retry-After +
// Cache-Control: no-store, distinct from rate-limit 429 responses.
function busy() {
  return serviceUnavailable("Many students are submitting right now. Please wait a few seconds and press Submit again — your details are kept.");
}

// Control-flow signals thrown inside the intake permit so the outer handler can
// map them to the correct HTTP response without leaking internals.
class IntakeBodyError extends Error {
  constructor(public status: number, message: string, public errors?: FieldErrors) {
    super(message);
    this.name = "IntakeBodyError";
  }
}
class IntakeValidationError extends Error {
  constructor(public errors: FieldErrors) {
    super("Validation failed");
    this.name = "IntakeValidationError";
  }
}
class IntakeDuplicateError extends Error {
  constructor(public errors: FieldErrors) {
    super("Duplicate");
    this.name = "IntakeDuplicateError";
  }
}

export async function POST(req: Request) {
  const ip = clientIp(req);
  const ipHash = hashIp(ip);

  // Early size rejection before parsing the multipart body.
  const contentLength = Number(req.headers.get("content-length") || 0);
  const hardLimit = (config.maxUploadMb + 2) * 1024 * 1024;
  if (contentLength > hardLimit) {
    return json(413, { ok: false, error: `The request is too large. Photo files must be no larger than ${config.maxUploadMb} MB.` });
  }

  // 1. A valid form session (from a distributed QR token) is mandatory.
  const ctx = await getFormContext();
  if (!ctx) {
    return json(403, {
      ok: false,
      error: "Your application session has expired. Please scan the official QR code or open the distributed link again.",
    });
  }

  // 2. CSRF bound to the server-side form session.
  if (!csrfOk(req, ctx.csrfToken)) {
    return json(403, { ok: false, error: "Security validation failed. Please reload the page and try again." });
  }

  // 3. Rate limits: per-IP submission quota + per-token quota.
  // Without a trusted proxy the client IP is unavailable (UNKNOWN_CLIENT_IP); a
  // shared per-IP bucket would then throttle the whole school, so the per-IP
  // quota only applies to identified clients. The per-token quota always applies.
  const identified = hasClientIdentity(ip);
  if (identified) {
    const ipLimit = await rateLimitHit(`sub:ip:${ipHash}`, config.submissionsPerHour, 3600);
    if (!ipLimit.allowed) {
      return tooManyRequests(
        ipLimit.retryAfterSeconds,
        `Submission limit reached. You can submit up to ${config.submissionsPerHour} applications per hour from this connection. Please try again later.`,
      );
    }
  }
  const tokenLimit = await rateLimitHit(`sub:tok:${ctx.accessTokenId}`, config.tokenSubmissionsPerHour, 3600);
  if (!tokenLimit.allowed) {
    return tooManyRequests(
      tokenLimit.retryAfterSeconds,
      "This application link is temporarily rate-limited. Please try again later.",
    );
  }
  void maybeCleanupRateLimits();

  // Abusive-client bucket: repeated malformed requests are throttled harder.
  // Peek first (no increment); increments happen only on actual failures.
  // Unidentified clients are tracked per form session so one student's mistakes never block others.
  const failureKey = identified ? `suberr:ip:${ipHash}` : `suberr:sess:${ctx.formSessionId}`;
  const failedAttempts = await rateLimitPeek(failureKey, 3600);
  if (failedAttempts.count >= 60) {
    return tooManyRequests(60, "Too many invalid requests. Please try again later.");
  }
  const countFailure = () => rateLimitHit(failureKey, 60, 3600);

  // 4. Acquire an intake permit BEFORE buffering/parsing the multipart body, so
  // a request waiting for capacity never retains a fully parsed photo/signature
  // buffer. The permit is held across buffering + image processing and released
  // before the database transaction (no DB txn is held while waiting or doing
  // CPU-heavy work).
  let values: ValidatedValues;
  let studentSignatureDataUrl: string;
  let photoKey: string | null;
  try {
    const result = await withIntakeSlot(async () => {
      let parsed: FormData;
      try {
        parsed = await readFormDataBounded(req, hardLimit);
      } catch (err) {
        await countFailure();
        if (err instanceof RequestBodyTooLargeError) {
          throw new IntakeBodyError(413, `The request is too large. Photo files must be no larger than ${config.maxUploadMb} MB.`);
        }
        throw new IntakeBodyError(400, "Malformed request.");
      }

      // Server-side validation (client checks are never trusted).
      const rawFields: Record<string, unknown> = {};
      for (const [key, value] of parsed.entries()) {
        if (typeof value === "string") rawFields[key] = value;
      }
      const { values: parsedValues, errors } = validateApplicationFields(rawFields);
      if (hasErrors(errors)) {
        await countFailure();
        throw new IntakeValidationError(errors);
      }

      // UX pre-check complements the unique database indexes; return only which
      // submitted fields conflict, never details from the existing application.
      const dupeConditions = [
        eq(studentApplications.studentIdNumber, parsedValues.studentIdNumber),
        eq(studentApplications.email, parsedValues.email ?? ""),
      ];
      const existing = await db
        .select({
          studentIdNumber: studentApplications.studentIdNumber,
          firstName: studentApplications.firstName,
          middleName: studentApplications.middleName,
          lastName: studentApplications.lastName,
          suffix: studentApplications.suffix,
          email: studentApplications.email,
        })
        .from(studentApplications)
        .where(and(isNull(studentApplications.deletedAt), or(...dupeConditions)))
        .limit(2);
      if (existing.length > 0) {
        const duplicateErrors: Record<string, string> = {};
        const name = (part: string | null | undefined) => (part ?? "").trim().toLowerCase();
        for (const match of existing) {
          let thisMatchIsDuplicate = false;
          if (match.studentIdNumber.toLowerCase() === parsedValues.studentIdNumber.toLowerCase()) {
            duplicateErrors.studentIdNumber = "This Student ID / LRN has already been submitted.";
            thisMatchIsDuplicate = true;
          }
          if (match.email?.toLowerCase() === parsedValues.email?.toLowerCase()) {
            duplicateErrors.email = "This email address has already been used for an application.";
            thisMatchIsDuplicate = true;
          }
          if (
            thisMatchIsDuplicate &&
            name(match.firstName) === name(parsedValues.firstName) &&
            name(match.middleName) === name(parsedValues.middleName) &&
            name(match.lastName) === name(parsedValues.lastName) &&
            name(match.suffix) === name(parsedValues.suffix)
          ) {
            duplicateErrors.firstName = "This name is already included in the matching submitted application.";
            duplicateErrors.lastName = "This name is already included in the matching submitted application.";
          }
        }
        await countFailure();
        throw new IntakeDuplicateError(duplicateErrors);
      }

      // The student signature is required and normalized as a transparent PNG.
      const signatureValue = parsed.get("studentSignature");
      if (
        typeof signatureValue !== "string" ||
        signatureValue.length > 410_000 ||
        !/^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/.test(signatureValue)
      ) {
        await countFailure();
        throw new IntakeValidationError({ studentSignature: "Draw your signature in the signature pad before submitting." });
      }
      let signatureDataUrl: string;
      try {
        signatureDataUrl = await processStudentSignature(
          Buffer.from(signatureValue.slice(signatureValue.indexOf(",") + 1), "base64"),
        );
      } catch (err) {
        await countFailure();
        if (err instanceof StudentSignatureError) {
          throw new IntakeValidationError({ studentSignature: err.message });
        }
        throw new IntakeValidationError({ studentSignature: "The signature could not be processed. Please sign again." });
      }

      // Secure photo pipeline (required for the student ID).
      const photo = parsed.get("photo");
      if (!(photo instanceof File) || photo.size === 0) {
        throw new IntakeValidationError({ photo: "An ID photo is required to submit your application." });
      }
      if (photo.size > config.maxUploadMb * 1024 * 1024) {
        throw new IntakeBodyError(413, "", { photo: `Photo exceeds the ${config.maxUploadMb} MB limit.` });
      }
      let key: string;
      try {
        const buffer = Buffer.from(await photo.arrayBuffer());
        const processed = await processStudentPhoto({ buffer, byteLength: buffer.length });
        key = processed.storageKey;
      } catch (err) {
        if (err instanceof PhotoError) {
          throw new IntakeBodyError(err.status, "", { photo: err.message });
        }
        throw new IntakeValidationError({ photo: "The photo could not be processed." });
      }

      return { values: parsedValues, studentSignatureDataUrl: signatureDataUrl, photoKey: key };
    }, { signal: req.signal });
    values = result.values;
    studentSignatureDataUrl = result.studentSignatureDataUrl;
    photoKey = result.photoKey;
  } catch (err) {
    if (err instanceof IntakeBusyError) return busy();
    if (err instanceof IntakeBodyError) {
      return json(err.status, { ok: false, error: err.message, ...(err.errors ? { errors: err.errors } : {}) });
    }
    if (err instanceof IntakeValidationError) {
      return json(422, { ok: false, error: "", errors: err.errors });
    }
    if (err instanceof IntakeDuplicateError) {
      return json(409, { ok: false, error: DUPLICATE_MESSAGE, errors: err.errors });
    }
    throw err;
  }

  // 5. Insert with collision-retried control number inside enforced uniqueness.
  for (let attempt = 0; attempt < 3; attempt++) {
    const code = newApplicationCode();
    const submittedAt = new Date();
    try {
      await db.transaction(async (tx) => {
        await tx.insert(studentApplications).values({
          applicationCode: code,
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
          photoStorageKey: photoKey,
          studentSignatureDataUrl,
          accessTokenId: ctx.accessTokenId,
          status: "pending",
          createdAt: submittedAt,
          updatedAt: submittedAt,
        });

        await audit({
          action: "application.submitted",
          entityType: "application",
          entityId: code,
          metadata: { gradeLevel: values.gradeLevel, hasPhoto: Boolean(photoKey) },
          ip,
        }, tx);
      });

      return json(201, {
        ok: true,
        applicationCode: code,
        submittedAt: formatDateTime(submittedAt),
      });
    } catch (err) {
      if (
        isDuplicateEntry(err) &&
        duplicateEntryMessage(err).includes("student_applications_code_uq")
      ) {
        continue; // control-number collision — regenerate and retry
      }
      if (isDuplicateEntry(err)) {
        await deletePhoto(photoKey);
        const message = duplicateEntryMessage(err);
        const duplicateErrors: Record<string, string> = {};
        if (message.includes("student_applications_student_no_uq")) {
          duplicateErrors.studentIdNumber = "This Student ID / LRN has already been submitted.";
        }
        if (message.includes("student_applications_email_uq")) {
          duplicateErrors.email = "This email address has already been used for an application.";
        }
        return json(409, {
          ok: false,
          error: DUPLICATE_MESSAGE,
          ...(Object.keys(duplicateErrors).length ? { errors: duplicateErrors } : {}),
        });
      }
      await deletePhoto(photoKey);
      throw err; // unexpected — handled by the platform error layer (no details leaked)
    }
  }

  await deletePhoto(photoKey);
  return json(500, { ok: false, error: "Could not allocate a control number. Please try again." });
}