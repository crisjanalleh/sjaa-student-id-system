import assert from "node:assert/strict";
import test from "node:test";
import {
  canTransitionTermStatus,
  isEligibleForTermValidation,
  validationMutationTarget,
} from "../src/lib/semester-validation";
import { validationGridFor } from "../src/lib/id-validation-grid";
import { csvCell } from "../src/lib/csv";
import type { CardValidationSnapshot } from "../src/db/schema";

test("academic terms can only move from draft to open and open to closed", () => {
  assert.equal(canTransitionTermStatus("draft", "open"), true);
  assert.equal(canTransitionTermStatus("open", "closed"), true);
  assert.equal(canTransitionTermStatus("draft", "closed"), false);
  assert.equal(canTransitionTermStatus("closed", "open"), false);
});

test("only active approved, printed, or claimed applications are eligible", () => {
  assert.equal(isEligibleForTermValidation("approved", null), true);
  assert.equal(isEligibleForTermValidation("printed", null), true);
  assert.equal(isEligibleForTermValidation("claimed", null), true);
  assert.equal(isEligibleForTermValidation("pending", null), false);
  assert.equal(isEligibleForTermValidation("approved", new Date()), false);
});

test("validation actions preserve the explicit current state", () => {
  assert.deepEqual(validationMutationTarget("validated", null), { ok: true, nextStatus: "validated" });
  assert.deepEqual(validationMutationTarget("not_enrolled", "validated"), { ok: true, nextStatus: "not_enrolled" });
  assert.deepEqual(validationMutationTarget("correct", "exempt"), { ok: true, nextStatus: "exempt" });
  assert.deepEqual(validationMutationTarget("correct", null), { ok: false, reason: "missing_validation" });
  assert.deepEqual(validationMutationTarget("revoked", "not_enrolled"), { ok: false, reason: "not_validated" });
  assert.deepEqual(validationMutationTarget("validated", "validated"), { ok: false, reason: "already_validated" });
});

function validation(
  schoolYear: string,
  semester: "first" | "second",
  status: CardValidationSnapshot["status"],
  academicTermId = 1,
): CardValidationSnapshot {
  return {
    academicTermId,
    schoolYear,
    semester,
    status,
    source: "physical_id_stamp",
    physicalValidatedOn: null,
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
    [true, false],
    [false, false],
  ]);
  const secondOnly = validationGridFor("2026-2027", "Grade 11", [
    validation("2026-2027", "second", "validated"),
  ]).rows;
  assert.deepEqual(secondOnly.map(({ firstSemester, secondSemester }) => [firstSemester, secondSemester]), [
    [false, true],
    [false, false],
  ]);
  assert.deepEqual(
    validationGridFor("2026-2027", "Grade 11", []).rows.map(({ firstSemester, secondSemester }) => [firstSemester, secondSemester]),
    [[false, false], [false, false]],
  );
});

test("CJ's confirmed historical SHS validations carry forward without validating future semesters", () => {
  const history = [
    validation("2026-2027", "first", "validated", 11),
    validation("2026-2027", "second", "validated", 12),
  ];
  const beforeNextYear = validationGridFor("2026-2027", "Grade 11", history).rows;
  assert.deepEqual(beforeNextYear.map(({ firstSemester, secondSemester }) => [firstSemester, secondSemester]), [
    [true, true],
    [false, false],
  ]);

  const afterFirstSemesterValidation = validationGridFor("2026-2027", "Grade 11", [
    ...history,
    validation("2027-2028", "first", "validated", 13),
  ]).rows;
  assert.deepEqual(afterFirstSemesterValidation.map(({ firstSemester, secondSemester }) => [firstSemester, secondSemester]), [
    [true, true],
    [true, false],
  ]);
});

test("validation outside the fixed card school-year range is reported, not misplaced", () => {
  const outside = validationGridFor("2026-2027", "Grade 11", [
    validation("2025-2026", "second", "validated"),
  ]);
  assert.equal(outside.rows[0].secondSemester, false);
  assert.equal(outside.outOfRange.length, 1);
});

test("CSV cells neutralize spreadsheet formulas as well as quoting content", () => {
  assert.equal(csvCell('=HYPERLINK("https://example.test")'), '"\'=HYPERLINK(""https://example.test"")"');
  assert.equal(csvCell("  +1+1"), '"\'  +1+1"');
  assert.equal(csvCell("Ordinary, value"), '"Ordinary, value"');
});
