import assert from "node:assert/strict";
import test from "node:test";
import { idCardDataFromApplication } from "../src/lib/id-card-data";
import { validationGridFor } from "../src/lib/id-validation-grid";
import { createPrintCardSnapshot, type ConfirmedValidationSnapshot } from "../src/lib/id-card-snapshot";
import type { IssuanceAcademicProfile } from "../src/lib/issuance-profile";
import type { CardValidationSnapshot } from "../src/db/schema";

const validation = (
  schoolYear: string,
  semester: "first" | "second",
  status: CardValidationSnapshot["status"],
  academicTermId = 1,
): ConfirmedValidationSnapshot => ({
  academicTermId,
  schoolYear,
  semester,
  status,
  source: "physical_id_stamp",
  physicalValidatedOn: null,
  gradeLevelAtValidation: "Grade 11",
  trackStrandAtValidation: "STEM",
});

const application = {
  applicationCode: "SJAA-TEST",
  studentIdNumber: "123456789012",
  firstName: "Juan",
  middleName: "Dela",
  lastName: "Cruz",
  suffix: "Jr",
  gradeLevel: "Grade 10",
  trackStrand: null,
  emergencyContactName: "Guardian",
  emergencyContactPhone: "09170000000",
  address: "School address",
  studentSignatureDataUrl: null,
  photoStorageKey: "photos/test.webp",
};

test("idCardDataFromApplication builds full name line with uppercase last name", () => {
  const data = idCardDataFromApplication(application);
  assert.equal(data.fullNameLine, "CRUZ, JUAN D. JR");
  assert.equal(data.controlNo, "SJAA-TEST");
  assert.equal(data.studentIdNumber, "123456789012");
});

test("idCardDataFromApplication handles null optional fields", () => {
  const plain = {
    ...application,
    middleName: null,
    suffix: null,
  };
  const data = idCardDataFromApplication(plain);
  assert.equal(data.fullNameLine, "CRUZ, JUAN");
});

test("idCardDataFromApplication passes studentSignatureDataUrl through", () => {
  const signed = { ...application, studentSignatureDataUrl: "data:image/png;base64,abc" };
  const data = idCardDataFromApplication(signed);
  assert.equal(data.studentSignatureDataUrl, "data:image/png;base64,abc");
});

test("idCardDataFromApplication default profile falls back to application intake fields", () => {
  const data = idCardDataFromApplication(application);
  assert.equal(data.gradeLevel, "Grade 10");
  assert.equal(data.trackStrand, null);
});

test("idCardDataFromApplication explicit profile overrides intake grade/strand", () => {
  const profile: IssuanceAcademicProfile = { gradeLevel: "Grade 11", trackStrand: "STEM" };
  const data = idCardDataFromApplication(application, profile);
  assert.equal(data.gradeLevel, "Grade 11");
  assert.equal(data.trackStrand, "STEM");
});

test("validationGridFor reports out-of-range validations for preview warning", () => {
  const { rows, outOfRange } = validationGridFor("2026-2027", "Grade 11", [
    validation("2024-2025", "second", "validated"),
    validation("2028-2029", "first", "validated"),
  ]);
  assert.deepEqual(rows.map(({ firstSemester, secondSemester }) => [firstSemester, secondSemester]), [
    [false, false],
    [false, false],
  ]);
  assert.deepEqual(outOfRange.map(({ schoolYear }) => schoolYear), ["2024-2025", "2028-2029"]);
});

test("createPrintCardSnapshot copies validations so later changes do not alter the snapshot", () => {
  const validations = [validation("2026-2027", "first", "validated")];
  const snapshot = createPrintCardSnapshot(
    application as any,
    { gradeLevel: "Grade 10", trackStrand: null },
    validations,
    7,
    new Date("2027-01-02T03:04:05.000Z"),
  );
  const issued = JSON.stringify(snapshot);
  validations[0] = { ...validations[0], status: "revoked" };
  assert.equal(JSON.stringify(snapshot), issued);
  assert.equal(snapshot.cardData.studentSignatureDataUrl, null);
});
