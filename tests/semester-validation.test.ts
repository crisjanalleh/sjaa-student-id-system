import assert from "node:assert/strict";
import test from "node:test";
import {
  canCorrectHistoricalValidation,
  canTransitionTermStatus,
  isCanonicalValidationVersion,
  isEligibleForTermValidation,
  validationVersionMatches,
  validationMutationTarget,
} from "../src/lib/semester-validation";
import { validationGridFor } from "../src/lib/id-validation-grid";
import { createPrintCardSnapshot, type ConfirmedValidationSnapshot } from "../src/lib/id-card-snapshot";
import { isValidIssuanceAcademicProfile, type IssuanceAcademicProfile } from "../src/lib/issuance-profile";
import { validationYearsFor } from "../src/lib/school-year";
import { readJsonResponse } from "../src/lib/client-response";
import { csvCell } from "../src/lib/csv";
import type { CardValidationSnapshot } from "../src/db/schema";

test("academic terms can only move from draft to open and open to closed", () => {
  assert.equal(canTransitionTermStatus("draft", "open"), true);
  assert.equal(canTransitionTermStatus("open", "closed"), true);
  assert.equal(canTransitionTermStatus("draft", "closed"), false);
  assert.equal(canTransitionTermStatus("closed", "open"), false);
});

test("client JSON parsing reports empty or malformed server responses clearly", async () => {
  const valid = await readJsonResponse<{ ok: boolean }>(
    new Response(JSON.stringify({ ok: true }), { headers: { "content-type": "application/json" } }),
    "Invalid response",
  );
  assert.deepEqual(valid, { ok: true });
  await assert.rejects(
    readJsonResponse(new Response(""), "The server returned an invalid response"),
    /The server returned an invalid response \(HTTP 200\)/,
  );
  await assert.rejects(
    readJsonResponse(new Response("<html>error</html>"), "The server returned an invalid response"),
    /The server returned an invalid response \(HTTP 200\)/,
  );
});

test("only active approved, printed, or claimed applications are eligible", () => {
  assert.equal(isEligibleForTermValidation("approved", null), true);
  assert.equal(isEligibleForTermValidation("printed", null), true);
  assert.equal(isEligibleForTermValidation("claimed", null), true);
  assert.equal(isEligibleForTermValidation("pending", null), false);
  assert.equal(isEligibleForTermValidation("approved", new Date()), false);
});

test("closed-term historical correction is limited to existing non-validated records", () => {
  assert.equal(canCorrectHistoricalValidation("closed", "not_enrolled"), true);
  assert.equal(canCorrectHistoricalValidation("closed", "exempt"), true);
  assert.equal(canCorrectHistoricalValidation("closed", "revoked"), true);
  assert.equal(canCorrectHistoricalValidation("closed", "validated"), false);
  assert.equal(canCorrectHistoricalValidation("closed", null), false);
  assert.equal(canCorrectHistoricalValidation("open", "revoked"), false);
});

test("validation actions preserve the explicit current state", () => {
  assert.deepEqual(validationMutationTarget("validated", null), { ok: true, nextStatus: "validated" });
  assert.deepEqual(validationMutationTarget("not_enrolled", "validated"), { ok: true, nextStatus: "not_enrolled" });
  assert.deepEqual(validationMutationTarget("correct", "exempt"), { ok: true, nextStatus: "exempt" });
  assert.deepEqual(validationMutationTarget("correct", null), { ok: false, reason: "missing_validation" });
  assert.deepEqual(validationMutationTarget("revoked", "not_enrolled"), { ok: false, reason: "not_validated" });
  assert.deepEqual(validationMutationTarget("validated", "validated"), { ok: false, reason: "already_validated" });
});

test("validation versions match the exact canonical timestamp or the explicit empty state", () => {
  const updatedAt = new Date("2026-01-02T03:04:05.006Z");
  assert.equal(isCanonicalValidationVersion(updatedAt.toISOString()), true);
  assert.equal(isCanonicalValidationVersion("2026-01-02T03:04:05.006+00:00"), false);
  assert.equal(isCanonicalValidationVersion("not-a-date"), false);
  assert.equal(validationVersionMatches(null, null), true);
  assert.equal(validationVersionMatches(null, updatedAt.toISOString()), false);
  assert.equal(validationVersionMatches(updatedAt, updatedAt.toISOString()), true);
  assert.equal(validationVersionMatches(updatedAt, "2026-01-02T03:04:05.005Z"), false);
  assert.equal(validationVersionMatches(updatedAt, null), false);
});

function validation(
  schoolYear: string,
  semester: "first" | "second",
  status: CardValidationSnapshot["status"],
  academicTermId = 1,
): ConfirmedValidationSnapshot {
  return {
    academicTermId,
    schoolYear,
    semester,
    status,
    source: "physical_id_stamp",
    physicalValidatedOn: null,
    gradeLevelAtValidation: "Grade 11",
    trackStrandAtValidation: "STEM",
  };
}

test("only validated records mark their exact semester cells", () => {
  const { rows } = validationGridFor("2026-2027", "Grade 11", [
    validation("2026-2027", "first", "validated"),
    validation("2026-2027", "second", "not_enrolled", 2),
    validation("2027-2028", "first", "exempt", 3),
    validation("2027-2028", "second", "revoked", 4),
  ]);
  assert.deepEqual(rows.map(({ firstSemester, secondSemester }) => [firstSemester, secondSemester]), [
    [false, false],
    [true, false],
  ]);
  const secondOnly = validationGridFor("2026-2027", "Grade 11", [
    validation("2026-2027", "second", "validated"),
  ]).rows;
  assert.deepEqual(secondOnly.map(({ firstSemester, secondSemester }) => [firstSemester, secondSemester]), [
    [false, false],
    [false, true],
  ]);
  assert.deepEqual(
    validationGridFor("2026-2027", "Grade 11", []).rows.map(({ firstSemester, secondSemester }) => [firstSemester, secondSemester]),
    [[false, false], [false, false]],
  );
});

test("CJ's 2027-2028 issuance carries forward both historical semester validations", () => {
  const history = [
    validation("2026-2027", "first", "validated", 11),
    validation("2026-2027", "second", "validated", 12),
  ];
  const beforeNextYear = validationGridFor("2027-2028", "Grade 11", history).rows;
  assert.deepEqual(beforeNextYear.map(({ schoolYear }) => schoolYear), ["2026-2027", "2027-2028"]);
  assert.deepEqual(beforeNextYear.map(({ firstSemester, secondSemester }) => [firstSemester, secondSemester]), [
    [true, true],
    [false, false],
  ]);

  const afterFirstSemesterValidation = validationGridFor("2027-2028", "Grade 11", [
    ...history,
    validation("2027-2028", "first", "validated", 13),
  ]).rows;
  assert.deepEqual(afterFirstSemesterValidation.map(({ firstSemester, secondSemester }) => [firstSemester, secondSemester]), [
    [true, true],
    [true, false],
  ]);
  const afterSecondSemesterValidation = validationGridFor("2027-2028", "Grade 11", [
    ...history,
    validation("2027-2028", "first", "validated", 13),
    validation("2027-2028", "second", "validated", 14),
  ]).rows;
  assert.deepEqual(afterSecondSemesterValidation.map(({ firstSemester, secondSemester }) => [firstSemester, secondSemester]), [
    [true, true],
    [true, true],
  ]);
});

test("validation range ends at the issue year for SHS and JHS", () => {
  assert.deepEqual(validationYearsFor("2026-2027", 2), ["2025 - 2026", "2026 - 2027"]);
  assert.deepEqual(validationYearsFor("2027-2028", 2), ["2026 - 2027", "2027 - 2028"]);
  assert.deepEqual(validationYearsFor("2027-2028", 4), [
    "2024 - 2025",
    "2025 - 2026",
    "2026 - 2027",
    "2027 - 2028",
  ]);
  assert.deepEqual(
    validationGridFor("2027-2028", "Grade 10", []).rows.map(({ schoolYear }) => schoolYear),
    ["2024-2025", "2025-2026", "2026-2027", "2027-2028"],
  );
});

test("future and too-old validations are reported rather than mapped into another row", () => {
  const outside = validationGridFor("2027-2028", "Grade 11", [
    validation("2024-2025", "second", "validated"),
    validation("2028-2029", "first", "validated"),
  ]);
  assert.deepEqual(outside.rows.map(({ firstSemester, secondSemester }) => [firstSemester, secondSemester]), [
    [false, false],
    [false, false],
  ]);
  assert.deepEqual(outside.outOfRange.map(({ schoolYear }) => schoolYear), ["2024-2025", "2028-2029"]);
});

const snapshotApplication = (gradeLevel: string, trackStrand: string | null) => ({
  applicationCode: "SJAA-TEST",
  studentIdNumber: "123456789012",
  firstName: "CJ",
  middleName: null,
  lastName: "Student",
  suffix: null,
  gradeLevel,
  trackStrand,
  emergencyContactName: "Guardian",
  emergencyContactPhone: "09170000000",
  address: "School address",
  studentSignatureDataUrl: null,
  photoStorageKey: "photos/test.webp",
});

test("issuance snapshots freeze confirmed profiles without rewriting intake data", () => {
  const cases: Array<[string, string | null, IssuanceAcademicProfile]> = [
    ["Grade 10", null, { gradeLevel: "Grade 11", trackStrand: "STEM" }],
    ["Grade 11", "STEM", { gradeLevel: "Grade 12", trackStrand: "STEM" }],
  ];
  for (const [intakeGrade, intakeStrand, confirmed] of cases) {
    assert.equal(isValidIssuanceAcademicProfile(confirmed), true);
    const application = snapshotApplication(intakeGrade, intakeStrand);
    const snapshot = createPrintCardSnapshot(application, confirmed, [], 7, new Date("2027-01-02T03:04:05.000Z"));
    assert.equal(snapshot.cardData.gradeLevel, confirmed.gradeLevel);
    assert.equal(snapshot.cardData.trackStrand, confirmed.trackStrand);
    assert.equal(application.gradeLevel, intakeGrade);
    assert.equal(application.trackStrand, intakeStrand);
    assert.deepEqual(snapshot.academicProfileConfirmation, {
      ...confirmed,
      confirmedByAdminId: 7,
      confirmedAt: "2027-01-02T03:04:05.000Z",
    });
  }
  assert.equal(isValidIssuanceAcademicProfile({ gradeLevel: "Grade 10", trackStrand: "STEM" }), false);
  assert.equal(isValidIssuanceAcademicProfile({ gradeLevel: "Grade 12", trackStrand: null }), false);
});

test("an issued validation snapshot is unchanged when current term records later change", () => {
  const validations = [validation("2026-2027", "first", "validated")];
  const snapshot = createPrintCardSnapshot(
    snapshotApplication("Grade 11", "STEM"),
    { gradeLevel: "Grade 11", trackStrand: "STEM" },
    validations,
    7,
    new Date("2027-01-02T03:04:05.000Z"),
  );
  const issuedSnapshot = JSON.stringify(snapshot);
  validations.push(validation("2027-2028", "second", "validated", 2));
  validations[0] = { ...validations[0], status: "revoked" };
  assert.equal(JSON.stringify(snapshot), issuedSnapshot);
  assert.deepEqual(
    validationGridFor("2027-2028", snapshot.cardData.gradeLevel, snapshot.validations).rows
      .map(({ firstSemester, secondSemester }) => [firstSemester, secondSemester]),
    [[true, false], [false, false]],
  );
});

test("CSV cells neutralize spreadsheet formulas as well as quoting content", () => {
  assert.equal(csvCell('=HYPERLINK("https://example.test")'), '"\'=HYPERLINK(""https://example.test"")"');
  assert.equal(csvCell("  +1+1"), '"\'  +1+1"');
  assert.equal(csvCell("Ordinary, value"), '"Ordinary, value"');
});
