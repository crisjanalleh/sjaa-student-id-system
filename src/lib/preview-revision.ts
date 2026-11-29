import { sha256Hex } from "@/lib/crypto";
import type { AdminTemplateConfig, CardValidationSnapshot } from "@/db/schema";
import { isValidIssuanceAcademicProfile } from "@/lib/issuance-profile";
import type { IssuanceAcademicProfile } from "@/lib/issuance-profile";

export type PreviewRevisionInput = {
  applicationId: number;
  applicationCode: string;
  studentIdNumber: string;
  firstName: string;
  middleName: string | null;
  lastName: string;
  suffix: string | null;
  emergencyContactName: string;
  emergencyContactPhone: string;
  address: string;
  studentSignatureDataUrl: string | null;
  photoStorageKey: string | null;
  validations: readonly CardValidationSnapshot[];
  template: AdminTemplateConfig & { version: number };
  profile: IssuanceAcademicProfile;
};

export type ProfileDerivationInput = {
  requestedGradeLevel: string | undefined;
  requestedTrackStrand: string | undefined;
  applicationGradeLevel: string;
  applicationTrackStrand: string | null;
};

/**
 * Derive the effective issuance profile from the administrator's requested
 * grade/strand and the application's original intake data.
 *
 * Rules:
 * - Effective grade = requested grade ?? application grade.
 * - If effective grade is SHS (11/12), use the requested strand.
 *   - If no requested strand and effective grade matches the original SHS grade,
 *     fall back to the application's stored strand.
 *   - Otherwise null.
 * - If effective grade is JHS, strand must be null.
 */
export function deriveEffectiveProfile(input: ProfileDerivationInput): IssuanceAcademicProfile {
  const effectiveGradeLevel = input.requestedGradeLevel ?? input.applicationGradeLevel;
  const effectiveTrackStrand =
    effectiveGradeLevel === "Grade 11" || effectiveGradeLevel === "Grade 12"
      ? input.requestedTrackStrand ??
        (input.applicationGradeLevel === effectiveGradeLevel
          ? input.applicationTrackStrand ?? null
          : null)
      : null;

  return {
    gradeLevel: effectiveGradeLevel,
    trackStrand: effectiveTrackStrand,
  };
}

export function validateEffectiveProfile(
  input: ProfileDerivationInput,
): { profile: IssuanceAcademicProfile; valid: boolean; error?: string } {
  const profile = deriveEffectiveProfile(input);
  if (!isValidIssuanceAcademicProfile(profile)) {
    return {
      profile,
      valid: false,
      error:
        "Please select a valid grade and strand for this student before previewing. SHS (Grade 11/12) requires a strand; JHS must have no strand.",
    };
  }
  return { profile, valid: true };
}

function deterministicValidations(validations: readonly CardValidationSnapshot[]) {
  return [...validations]
    .sort((a, b) => a.academicTermId - b.academicTermId)
    .map((v) => ({
      academicTermId: v.academicTermId,
      schoolYear: v.schoolYear,
      semester: v.semester,
      status: v.status,
      source: v.source,
      physicalValidatedOn: v.physicalValidatedOn,
      gradeLevelAtValidation: v.gradeLevelAtValidation,
      trackStrandAtValidation: v.trackStrandAtValidation,
    }));
}

export function computePreviewRevision(input: PreviewRevisionInput): string {
  const payload = {
    application: {
      applicationId: input.applicationId,
      applicationCode: input.applicationCode,
      studentIdNumber: input.studentIdNumber,
      firstName: input.firstName,
      middleName: input.middleName,
      lastName: input.lastName,
      suffix: input.suffix,
      emergencyContactName: input.emergencyContactName,
      emergencyContactPhone: input.emergencyContactPhone,
      address: input.address,
      studentSignatureDataUrl: input.studentSignatureDataUrl,
      photoStorageKey: input.photoStorageKey,
    },
    validations: deterministicValidations(input.validations),
    template: {
      version: input.template.version,
      schoolYear: input.template.schoolYear,
      orientation: input.template.orientation,
      showTrackStrand: input.template.showTrackStrand,
      showEmergencyContact: input.template.showEmergencyContact,
      signatoryName: input.template.signatoryName,
      signatoryTitle: input.template.signatoryTitle,
      designSettings: input.template.designSettings,
    },
    profile: {
      gradeLevel: input.profile.gradeLevel,
      trackStrand: input.profile.trackStrand,
    },
  };
  return sha256Hex(JSON.stringify(payload));
}

export type BatchConflictClassification =
  | { kind: "stale_preview"; staleCodes: string[] }
  | { kind: "template_mismatch" }
  | { kind: "other"; error: string };

export type BatchConflictResponse = {
  code?: string;
  error?: string;
  staleApplicationCodes?: string[];
};

export type StrictTemplateVersionResult =
  | { ok: true; version: number }
  | { ok: false; code: "invalid_template_version"; error: string };

const DECIMAL_INTEGER = /^\d+$/;

/**
 * Pure parser for the batch-request preview-revisions map.
 *
 * Shared by the POST handler so there is a single implementation of request
 * parsing. Returns the parsed revisions map on success, or a 422 error
 * message when the map is missing or any selected student lacks a revision.
 */
export type ParsePreviewRevisionsResult =
  | { ok: true; revisions: Map<number, string> }
  | { ok: false; error: string };

export function parsePreviewRevisions(
  ids: number[],
  previewRevisionsRaw: unknown,
): ParsePreviewRevisionsResult {
  if (
    !previewRevisionsRaw ||
    typeof previewRevisionsRaw !== "object" ||
    Array.isArray(previewRevisionsRaw)
  ) {
    return {
      ok: false,
      error: "Preview revisions are required for every selected student.",
    };
  }
  const revisions = new Map<number, string>();
  const raw = previewRevisionsRaw as Record<string, unknown>;
  for (const id of ids) {
    const revision = raw[String(id)];
    if (typeof revision !== "string" || revision.length === 0) {
      return {
        ok: false,
        error: "Missing preview revision for one or more students. Refresh the preview and try again.",
      };
    }
    revisions.set(id, revision);
  }
  return { ok: true, revisions };
}

/**
 * Strictly parse a template-version query parameter.
 *
 * Rejects: null, empty string, whitespace-only, fractional values,
 * trailing characters, scientific notation, negative values, zero,
 * and unsafe integers.
 */
export function parseStrictTemplateVersion(raw: string | null): StrictTemplateVersionResult {
  if (raw === null || raw === "") {
    return {
      ok: false,
      code: "invalid_template_version",
      error: "A template version is required to generate a card preview.",
    };
  }
  if (!DECIMAL_INTEGER.test(raw)) {
    return {
      ok: false,
      code: "invalid_template_version",
      error: "Template version must be a positive whole number.",
    };
  }
  const version = Number(raw);
  if (!Number.isSafeInteger(version) || version <= 0) {
    return {
      ok: false,
      code: "invalid_template_version",
      error: "Template version must be a positive whole number.",
    };
  }
  return { ok: true, version };
}

/**
 * Classify an HTTP 409 batch-creation response so the client can distinguish
 * a genuine stale-preview conflict from other business conflicts (not approved,
 * already printed, records missing, etc.) and from template-version mismatches.
 */
export function classifyBatchConflict(response: BatchConflictResponse): BatchConflictClassification {
  if (
    response.code === "preview_stale" &&
    response.staleApplicationCodes &&
    response.staleApplicationCodes.length > 0
  ) {
    return { kind: "stale_preview", staleCodes: response.staleApplicationCodes };
  }
  if (response.code === "template_version_mismatch") {
    return { kind: "template_mismatch" };
  }
  return { kind: "other", error: response.error ?? "Unknown conflict" };
}
