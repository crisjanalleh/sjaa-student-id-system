import assert from "node:assert/strict";
import test from "node:test";
import {
  computePreviewRevision,
  deriveEffectiveProfile,
  parseStrictTemplateVersion,
  type PreviewRevisionInput,
  validateEffectiveProfile,
} from "../src/lib/preview-revision";
import {
  classifyBatchConflict,
  type BatchConflictClassification,
} from "../src/lib/batch-conflict";
import type { AdminTemplateConfig, CardValidationSnapshot } from "@/db/schema";
import type { IssuanceAcademicProfile } from "@/lib/issuance-profile";

function makeValidation(overrides: Partial<CardValidationSnapshot> = {}): CardValidationSnapshot {
  return {
    academicTermId: 1,
    schoolYear: "2026-2027",
    semester: "first",
    status: "validated",
    source: "digital",
    physicalValidatedOn: null,
    gradeLevelAtValidation: "Grade 10",
    trackStrandAtValidation: null,
    ...overrides,
  };
}

function makeTemplate(overrides: Partial<AdminTemplateConfig> & { version?: number } = {}): AdminTemplateConfig & { version: number } {
  return {
    version: 1,
    schoolYear: "2026-2027",
    orientation: "portrait",
    showTrackStrand: true,
    showEmergencyContact: true,
    signatoryName: "Principal Name",
    signatoryTitle: "School Principal",
    designSettings: {
      signatorySignature: null,
      signatoryScale: 1,
      signatoryOffsetX: 0,
      signatoryOffsetY: 0,
      nameFontSize: 14,
      detailFontScale: 1,
      nameOffsetX: 0,
      nameOffsetY: 0,
      photoScale: 1,
      photoOffsetX: 0,
      photoOffsetY: 0,
    },
    ...overrides,
  } as AdminTemplateConfig & { version: number };
}

function baseInput(): PreviewRevisionInput {
  return {
    applicationId: 101,
    applicationCode: "SJAA-26-AB7K9M",
    studentIdNumber: "123456789012",
    firstName: "Juan",
    middleName: "Dela",
    lastName: "Cruz",
    suffix: "Jr",
    emergencyContactName: "Guardian",
    emergencyContactPhone: "09170000000",
    address: "123 School St, Manila",
    studentSignatureDataUrl: null,
    photoStorageKey: "photos/101.webp",
    validations: [makeValidation({ academicTermId: 1 })],
    template: makeTemplate(),
    profile: { gradeLevel: "Grade 10", trackStrand: null },
  };
}

/* ========================================================================
   1. Effective issuance-profile derivation
   ======================================================================== */

test("deriveEffectiveProfile: Grade 10 -> Grade 11 + STEM", () => {
  const profile = deriveEffectiveProfile({
    requestedGradeLevel: "Grade 11",
    requestedTrackStrand: "STEM",
    applicationGradeLevel: "Grade 10",
    applicationTrackStrand: null,
  });
  assert.deepEqual(profile, { gradeLevel: "Grade 11", trackStrand: "STEM" });
});

test("deriveEffectiveProfile: Grade 10 -> Grade 12 + ABM", () => {
  const profile = deriveEffectiveProfile({
    requestedGradeLevel: "Grade 12",
    requestedTrackStrand: "ABM",
    applicationGradeLevel: "Grade 10",
    applicationTrackStrand: null,
  });
  assert.deepEqual(profile, { gradeLevel: "Grade 12", trackStrand: "ABM" });
});

test("deriveEffectiveProfile: Grade 11 + STEM -> Grade 10 (SHS to JHS clears strand)", () => {
  const profile = deriveEffectiveProfile({
    requestedGradeLevel: "Grade 10",
    requestedTrackStrand: undefined,
    applicationGradeLevel: "Grade 11",
    applicationTrackStrand: "STEM",
  });
  assert.deepEqual(profile, { gradeLevel: "Grade 10", trackStrand: null });
});

test("deriveEffectiveProfile: Grade 12 + ABM -> Grade 11 + HUMSS (strand follows new grade)", () => {
  const profile = deriveEffectiveProfile({
    requestedGradeLevel: "Grade 11",
    requestedTrackStrand: "HUMSS",
    applicationGradeLevel: "Grade 12",
    applicationTrackStrand: "ABM",
  });
  assert.deepEqual(profile, { gradeLevel: "Grade 11", trackStrand: "HUMSS" });
});

test("deriveEffectiveProfile: Grade 11 without a strand -> trackStrand is null (invalid)", () => {
  const profile = deriveEffectiveProfile({
    requestedGradeLevel: "Grade 11",
    requestedTrackStrand: undefined,
    applicationGradeLevel: "Grade 11",
    applicationTrackStrand: null,
  });
  assert.deepEqual(profile, { gradeLevel: "Grade 11", trackStrand: null });
});

test("deriveEffectiveProfile: JHS profile -> strand remains null even if requestedTrackStrand is set", () => {
  const profile = deriveEffectiveProfile({
    requestedGradeLevel: "Grade 10",
    requestedTrackStrand: "STEM",
    applicationGradeLevel: "Grade 10",
    applicationTrackStrand: null,
  });
  assert.deepEqual(profile, { gradeLevel: "Grade 10", trackStrand: null });
});

test("deriveEffectiveProfile: no requested values falls back to application data", () => {
  const profile = deriveEffectiveProfile({
    requestedGradeLevel: undefined,
    requestedTrackStrand: undefined,
    applicationGradeLevel: "Grade 11",
    applicationTrackStrand: "STEM",
  });
  assert.deepEqual(profile, { gradeLevel: "Grade 11", trackStrand: "STEM" });
});

/* ========================================================================
   2. Invalid SHS profiles without strands
   ======================================================================== */

test("validateEffectiveProfile: Grade 11 without strand is invalid", () => {
  const result = validateEffectiveProfile({
    requestedGradeLevel: "Grade 11",
    requestedTrackStrand: undefined,
    applicationGradeLevel: "Grade 10",
    applicationTrackStrand: null,
  });
  assert.equal(result.valid, false);
  assert.equal(result.profile.trackStrand, null);
  assert.ok(result.error);
});

test("validateEffectiveProfile: Grade 12 without strand is invalid", () => {
  const result = validateEffectiveProfile({
    requestedGradeLevel: "Grade 12",
    requestedTrackStrand: undefined,
    applicationGradeLevel: "Grade 10",
    applicationTrackStrand: null,
  });
  assert.equal(result.valid, false);
  assert.equal(result.profile.trackStrand, null);
  assert.ok(result.error);
});

test("validateEffectiveProfile: Grade 11 + STEM is valid", () => {
  const result = validateEffectiveProfile({
    requestedGradeLevel: "Grade 11",
    requestedTrackStrand: "STEM",
    applicationGradeLevel: "Grade 10",
    applicationTrackStrand: null,
  });
  assert.equal(result.valid, true);
  assert.deepEqual(result.profile, { gradeLevel: "Grade 11", trackStrand: "STEM" });
});

test("validateEffectiveProfile: JHS with null strand is valid", () => {
  const result = validateEffectiveProfile({
    requestedGradeLevel: "Grade 10",
    requestedTrackStrand: undefined,
    applicationGradeLevel: "Grade 10",
    applicationTrackStrand: null,
  });
  assert.equal(result.valid, true);
  assert.deepEqual(result.profile, { gradeLevel: "Grade 10", trackStrand: null });
});

/* ========================================================================
   3. Preview revision generation for each effective profile
   ======================================================================== */

test("computePreviewRevision: same profile produces same revision", () => {
  const input = baseInput();
  const first = computePreviewRevision(input);
  const second = computePreviewRevision(baseInput());
  assert.equal(first, second);
});

test("computePreviewRevision: Grade 10 -> Grade 11 + STEM changes revision", () => {
  const before = computePreviewRevision(baseInput());
  const after = computePreviewRevision({
    ...baseInput(),
    profile: { gradeLevel: "Grade 11", trackStrand: "STEM" },
  });
  assert.notEqual(before, after);
});

test("computePreviewRevision: Grade 11 + STEM -> Grade 10 (strand cleared) changes revision", () => {
  const before = computePreviewRevision({
    ...baseInput(),
    profile: { gradeLevel: "Grade 11", trackStrand: "STEM" },
  });
  const after = computePreviewRevision({
    ...baseInput(),
    profile: { gradeLevel: "Grade 10", trackStrand: null },
  });
  assert.notEqual(before, after);
});

test("computePreviewRevision: changing strand changes revision", () => {
  const before = computePreviewRevision({
    ...baseInput(),
    profile: { gradeLevel: "Grade 11", trackStrand: "STEM" },
  });
  const after = computePreviewRevision({
    ...baseInput(),
    profile: { gradeLevel: "Grade 11", trackStrand: "ABM" },
  });
  assert.notEqual(before, after);
});

/* ========================================================================
   4 & 5. Template version matching / mismatch (via classification)
   ======================================================================== */

test("classifyBatchConflict: template_version_mismatch is template_mismatch kind", () => {
  const result = classifyBatchConflict({
    code: "template_version_mismatch",
    error: "The ID template changed after Batch Printing was opened.",
  });
  assert.equal((result as { kind: string }).kind, "template_mismatch");
});

test("classifyBatchConflict: preview_stale with codes is stale_preview kind", () => {
  const result = classifyBatchConflict({
    code: "preview_stale",
    error: "One or more records changed after preview.",
    staleApplicationCodes: ["SJAA-26-AB7K9M"],
  });
  assert.equal((result as { kind: string }).kind, "stale_preview");
  assert.deepEqual((result as { staleCodes: string[] }).staleCodes, ["SJAA-26-AB7K9M"]);
});

test("classifyBatchConflict: other 409 codes are other kind", () => {
  const result = classifyBatchConflict({
    code: "not_approved",
    error: "Only approved records can be printed.",
  });
  assert.equal((result as { kind: string }).kind, "other");
  assert.equal((result as { error: string }).error, "Only approved records can be printed.");
});

test("classifyBatchConflict: missing code is other kind", () => {
  const result = classifyBatchConflict({ error: "Some conflict" });
  assert.equal((result as { kind: string }).kind, "other");
});

test("classifyBatchConflict: preview_stale without codes is other kind", () => {
  const result = classifyBatchConflict({
    code: "preview_stale",
    error: "Some conflict",
  });
  assert.equal((result as { kind: string }).kind, "other");
});

/* ========================================================================
   6. Revision invalidation on refresh (state logic)
   ======================================================================== */

test("refresh clears revision and review state (simulated)", () => {
  const revisions = new Map<number, string>([[1, "rev-A"], [2, "rev-B"]]);
  const reviewed = new Set<number>([1, 2]);

  // Simulate refreshAllPreviews
  const nextRevisions = new Map();
  const nextReviewed = new Set<number>();
  assert.equal(nextRevisions.size, 0);
  assert.equal(nextReviewed.size, 0);

  // Simulate refreshPreview(1)
  const revAfterRefresh = new Map(revisions);
  revAfterRefresh.delete(1);
  const reviewedAfterRefresh = new Set(reviewed);
  reviewedAfterRefresh.delete(1);
  assert.equal(revAfterRefresh.has(1), false);
  assert.equal(revAfterRefresh.has(2), true);
  assert.equal(reviewedAfterRefresh.has(1), false);
  assert.equal(reviewedAfterRefresh.has(2), true);
});

test("review invalidation when revision changes (simulated)", () => {
  const revisions = new Map<number, string>([[1, "rev-A"]]);
  const reviewed = new Map<number, string>([[1, "rev-A"]]);

  // Revision for student 1 changes from rev-A to rev-B -> review no longer matches
  const nextRevisions = new Map(revisions);
  nextRevisions.set(1, "rev-B");
  const oldRev = revisions.get(1);
  const newRev = nextRevisions.get(1);
  assert.notEqual(oldRev, newRev);

  const isReviewedAfterChange =
    newRev !== undefined && reviewed.get(1) === newRev;
  assert.equal(isReviewedAfterChange, false);
});

/* ========================================================================
   7. Strict template version validation (production parser)
   ======================================================================== */

test("template version validation: missing query value (null)", () => {
  const result = parseStrictTemplateVersion(null);
  assert.equal(result.ok, false);
  assert.equal(result.code, "invalid_template_version");
});

test("template version validation: empty string", () => {
  const result = parseStrictTemplateVersion("");
  assert.equal(result.ok, false);
  assert.equal(result.code, "invalid_template_version");
});

test("template version validation: whitespace-only", () => {
  const result = parseStrictTemplateVersion("   ");
  assert.equal(result.ok, false);
  assert.equal(result.code, "invalid_template_version");
});

test("template version validation: malformed characters", () => {
  const result = parseStrictTemplateVersion("abc");
  assert.equal(result.ok, false);
  assert.equal(result.code, "invalid_template_version");
});

test("template version validation: decimal value", () => {
  const result = parseStrictTemplateVersion("1.5");
  assert.equal(result.ok, false);
  assert.equal(result.code, "invalid_template_version");
});

test("template version validation: scientific notation", () => {
  const result = parseStrictTemplateVersion("1e2");
  assert.equal(result.ok, false);
  assert.equal(result.code, "invalid_template_version");
});

test("template version validation: negative value", () => {
  const result = parseStrictTemplateVersion("-1");
  assert.equal(result.ok, false);
  assert.equal(result.code, "invalid_template_version");
});

test("template version validation: zero", () => {
  const result = parseStrictTemplateVersion("0");
  assert.equal(result.ok, false);
  assert.equal(result.code, "invalid_template_version");
});

test("template version validation: trailing characters", () => {
  const result = parseStrictTemplateVersion("1abc");
  assert.equal(result.ok, false);
  assert.equal(result.code, "invalid_template_version");
});

test("template version validation: unsafe integer", () => {
  const result = parseStrictTemplateVersion("9007199254740992");
  assert.equal(result.ok, false);
  assert.equal(result.code, "invalid_template_version");
});

test("template version validation: valid positive integer", () => {
  const result = parseStrictTemplateVersion("1");
  assert.equal(result.ok, true);
  assert.equal(result.version, 1);
});

test("template version validation: valid large safe integer", () => {
  const result = parseStrictTemplateVersion(String(Number.MAX_SAFE_INTEGER));
  assert.equal(result.ok, true);
  assert.equal(result.version, Number.MAX_SAFE_INTEGER);
});

test("template version validation: valid multi-digit integer", () => {
  const result = parseStrictTemplateVersion("25");
  assert.equal(result.ok, true);
  assert.equal(result.version, 25);
});

/* ========================================================================
   8. Conflict classification (pure logic)
   ======================================================================== */

test("classifyBatchConflict: template_version_mismatch without stale codes is template_mismatch", () => {
  const result = classifyBatchConflict({
    code: "template_version_mismatch",
    error: "Template changed.",
  });
  assert.equal((result as { kind: string }).kind, "template_mismatch");
});

test("classifyBatchConflict: preview_stale with codes is stale_preview (not confused with template)", () => {
  const result = classifyBatchConflict({
    code: "preview_stale",
    error: "Records changed.",
    staleApplicationCodes: ["SJAA-26-AB7K9M"],
  });
  assert.equal((result as { kind: string }).kind, "stale_preview");
});

test("classifyBatchConflict: not_approved is other kind", () => {
  const result = classifyBatchConflict({
    code: "not_approved",
    error: "Not approved.",
  });
  assert.equal((result as { kind: string }).kind, "other");
});

test("classifyBatchConflict: already_printed is other kind", () => {
  const result = classifyBatchConflict({
    code: "already_printed",
    error: "Already printed.",
  });
  assert.equal((result as { kind: string }).kind, "other");
});

test("classifyBatchConflict: records_missing is other kind", () => {
  const result = classifyBatchConflict({
    code: "records_missing",
    error: "Records missing.",
  });
  assert.equal((result as { kind: string }).kind, "other");
});

/* ========================================================================
   9. Review revision binding logic (simulated client state)
   ======================================================================== */

function isReviewed(
  previewRevisions: Map<number, string>,
  reviewedRevisions: Map<number, string>,
  applicationId: number,
): boolean {
  const revision = previewRevisions.get(applicationId);
  return revision !== undefined && reviewedRevisions.get(applicationId) === revision;
}

function allReviewed(
  selectedIds: number[],
  previewRevisions: Map<number, string>,
  reviewedRevisions: Map<number, string>,
): boolean {
  return selectedIds.length > 0 && selectedIds.every((id) => isReviewed(previewRevisions, reviewedRevisions, id));
}

test("review revision binding: reviewing current revision counts as reviewed", () => {
  const previewRevisions = new Map([[1, "rev-A"]]);
  const reviewedRevisions = new Map([[1, "rev-A"]]);
  assert.equal(isReviewed(previewRevisions, reviewedRevisions, 1), true);
});

test("review revision binding: revision mismatch means not reviewed", () => {
  const previewRevisions = new Map([[1, "rev-B"]]);
  const reviewedRevisions = new Map([[1, "rev-A"]]);
  assert.equal(isReviewed(previewRevisions, reviewedRevisions, 1), false);
});

test("review revision binding: no preview revision means not reviewed", () => {
  const previewRevisions = new Map<number, string>();
  const reviewedRevisions = new Map([[1, "rev-A"]]);
  assert.equal(isReviewed(previewRevisions, reviewedRevisions, 1), false);
});

test("review revision binding: replacing preview revision invalidates previous review", () => {
  const previewRevisions = new Map([[1, "rev-A"]]);
  const reviewedRevisions = new Map([[1, "rev-A"]]);
  assert.equal(isReviewed(previewRevisions, reviewedRevisions, 1), true);

  previewRevisions.set(1, "rev-B");
  assert.equal(isReviewed(previewRevisions, reviewedRevisions, 1), false);
});

test("review revision binding: clearing revision invalidates previous review", () => {
  const previewRevisions = new Map([[1, "rev-A"]]);
  const reviewedRevisions = new Map([[1, "rev-A"]]);
  assert.equal(isReviewed(previewRevisions, reviewedRevisions, 1), true);

  previewRevisions.delete(1);
  assert.equal(isReviewed(previewRevisions, reviewedRevisions, 1), false);
});

test("review revision binding: refreshing one student does not invalidate unrelated students", () => {
  const previewRevisions = new Map([[1, "rev-A"], [2, "rev-B"]]);
  const reviewedRevisions = new Map([[1, "rev-A"], [2, "rev-B"]]);

  // Simulate refreshPreview(1): delete revision and review for student 1 only
  previewRevisions.delete(1);
  reviewedRevisions.delete(1);

  assert.equal(isReviewed(previewRevisions, reviewedRevisions, 1), false);
  assert.equal(isReviewed(previewRevisions, reviewedRevisions, 2), true);
});

test("review revision binding: refreshing all previews invalidates all prior reviews", () => {
  const previewRevisions = new Map([[1, "rev-A"], [2, "rev-B"]]);
  const reviewedRevisions = new Map([[1, "rev-A"], [2, "rev-B"]]);

  // Simulate refreshAllPreviews: clear both maps
  previewRevisions.clear();
  reviewedRevisions.clear();

  assert.equal(allReviewed([1, 2], previewRevisions, reviewedRevisions), false);
});

test("review revision binding: deselecting a student removes eligibility for review completion", () => {
  const selectedIds = [1, 2];
  const previewRevisions = new Map([[1, "rev-A"], [2, "rev-B"]]);
  const reviewedRevisions = new Map([[1, "rev-A"], [2, "rev-B"]]);

  assert.equal(allReviewed(selectedIds, previewRevisions, reviewedRevisions), true);

  // Simulate deselecting student 2
  const remainingIds = selectedIds.filter((id) => id !== 2);
  assert.equal(allReviewed(remainingIds, previewRevisions, reviewedRevisions), true);
  assert.equal(remainingIds.length, 1);
});

