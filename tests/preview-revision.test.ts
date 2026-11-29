import assert from "node:assert/strict";
import test from "node:test";
import { computePreviewRevision, type PreviewRevisionInput } from "../src/lib/preview-revision";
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

function makeProfile(overrides: Partial<IssuanceAcademicProfile> = {}): IssuanceAcademicProfile {
  return { gradeLevel: "Grade 10", trackStrand: null, ...overrides };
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
    profile: makeProfile(),
  };
}

test("identical inputs produce identical revisions", () => {
  const input = baseInput();
  assert.equal(computePreviewRevision(input), computePreviewRevision(input));
});

test("reordering identical validation records does not change the revision", () => {
  const input = baseInput();
  input.validations = [
    makeValidation({ academicTermId: 3, schoolYear: "2028-2029", semester: "second" }),
    makeValidation({ academicTermId: 1, schoolYear: "2026-2027", semester: "first" }),
    makeValidation({ academicTermId: 2, schoolYear: "2027-2028", semester: "first" }),
  ];
  const reordered = [...input.validations].reverse();
  const first = computePreviewRevision({ ...input, validations: input.validations });
  const second = computePreviewRevision({ ...input, validations: reordered });
  assert.equal(first, second);
});

test("changing validation status changes the revision", () => {
  const input = baseInput();
  const before = computePreviewRevision(input);
  const after = computePreviewRevision({
    ...input,
    validations: [makeValidation({ status: "not_enrolled" })],
  });
  assert.notEqual(before, after);
});

test("changing semester changes the revision", () => {
  const input = baseInput();
  const before = computePreviewRevision(input);
  const after = computePreviewRevision({
    ...input,
    validations: [makeValidation({ semester: "second" })],
  });
  assert.notEqual(before, after);
});

test("changing school year changes the revision", () => {
  const input = baseInput();
  const before = computePreviewRevision(input);
  const after = computePreviewRevision({
    ...input,
    validations: [makeValidation({ schoolYear: "2027-2028" })],
  });
  assert.notEqual(before, after);
});

test("adding a validation record changes the revision", () => {
  const input = baseInput();
  const before = computePreviewRevision(input);
  const after = computePreviewRevision({
    ...input,
    validations: [...input.validations, makeValidation({ academicTermId: 2 })],
  });
  assert.notEqual(before, after);
});

test("removing a validation record changes the revision", () => {
  const input = baseInput();
  input.validations = [
    makeValidation({ academicTermId: 1 }),
    makeValidation({ academicTermId: 2 }),
  ];
  const before = computePreviewRevision(input);
  const after = computePreviewRevision({ ...input, validations: input.validations.slice(0, 1) });
  assert.notEqual(before, after);
});

test("changing application name changes the revision", () => {
  const input = baseInput();
  const before = computePreviewRevision(input);
  const after = computePreviewRevision({ ...input, lastName: "Santos" });
  assert.notEqual(before, after);
});

test("changing student ID changes the revision", () => {
  const input = baseInput();
  const before = computePreviewRevision(input);
  const after = computePreviewRevision({ ...input, studentIdNumber: "999999999999" });
  assert.notEqual(before, after);
});

test("changing application code changes the revision", () => {
  const input = baseInput();
  const before = computePreviewRevision(input);
  const after = computePreviewRevision({ ...input, applicationCode: "SJAA-26-ZZ0000" });
  assert.notEqual(before, after);
});

test("changing emergency contact information changes the revision", () => {
  const input = baseInput();
  const before = computePreviewRevision(input);
  const after = computePreviewRevision({
    ...input,
    emergencyContactName: "New Guardian",
    emergencyContactPhone: "09181111111",
  });
  assert.notEqual(before, after);
});

test("changing the student's address changes the revision", () => {
  const input = baseInput();
  const before = computePreviewRevision(input);
  const after = computePreviewRevision({ ...input, address: "456 Other St, Cebu" });
  assert.notEqual(before, after);
});

test("changing the photo storage key changes the revision", () => {
  const input = baseInput();
  const before = computePreviewRevision(input);
  const after = computePreviewRevision({ ...input, photoStorageKey: "photos/101-v2.webp" });
  assert.notEqual(before, after);
});

test("changing student signature data changes the revision", () => {
  const input = baseInput();
  const before = computePreviewRevision(input);
  const after = computePreviewRevision({
    ...input,
    studentSignatureDataUrl: "data:image/png;base64,abc123",
  });
  assert.notEqual(before, after);
});

test("changing template version changes the revision", () => {
  const input = baseInput();
  const before = computePreviewRevision(input);
  const after = computePreviewRevision({ ...input, template: makeTemplate({ version: 2 }) });
  assert.notEqual(before, after);
});

test("changing relevant template design settings changes the revision", () => {
  const input = baseInput();
  const before = computePreviewRevision(input);
  const after = computePreviewRevision({
    ...input,
    template: makeTemplate({ designSettings: { ...input.template.designSettings, nameFontSize: 16 } }),
  });
  assert.notEqual(before, after);
});

test("changing issuance grade level changes the revision", () => {
  const input = baseInput();
  const before = computePreviewRevision(input);
  const after = computePreviewRevision({ ...input, profile: makeProfile({ gradeLevel: "Grade 11" }) });
  assert.notEqual(before, after);
});

test("changing SHS strand changes the revision", () => {
  const input = baseInput();
  const profile: IssuanceAcademicProfile = { gradeLevel: "Grade 11", trackStrand: "STEM" };
  const before = computePreviewRevision({ ...input, profile });
  const after = computePreviewRevision({
    ...input,
    profile: { gradeLevel: "Grade 11", trackStrand: "ABM" },
  });
  assert.notEqual(before, after);
});

test("null and optional values are handled deterministically", () => {
  const input = baseInput();
  const first = computePreviewRevision(input);
  const second = computePreviewRevision(baseInput());
  assert.equal(first, second);

  const withSignature = computePreviewRevision({
    ...input,
    studentSignatureDataUrl: "data:image/png;base64,xyz",
  });
  const againWithSignature = computePreviewRevision({
    ...input,
    studentSignatureDataUrl: "data:image/png;base64,xyz",
  });
  assert.equal(withSignature, againWithSignature);
  assert.notEqual(first, withSignature);
});
