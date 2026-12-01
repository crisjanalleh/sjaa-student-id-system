import assert from "node:assert/strict";
import test from "node:test";
import {
  isCorrectCheck,
  isSupportedCheck,
  normalizeCheck,
  validationReasonChecks,
} from "../scripts/validation-reason-check-definitions";

const stateCheck = validationReasonChecks.find(
  (check) => check.name === "student_term_validations_state_check",
);
const provenanceCheck = validationReasonChecks.find(
  (check) => check.name === "student_term_validations_provenance_check",
);
assert.ok(stateCheck);
assert.ok(provenanceCheck);

const mariadbCurrentState =
  "`status` = 'validated' and `validated_at` is not null and `validated_by_admin_id` is not null or " +
  "`status` <> 'validated' and `validated_at` is null and `validated_by_admin_id` is null and " +
  "char_length(regexp_replace(coalesce(`reason`,''),'[[:space:]]','')) >= 8";
const mariadbCurrentProvenance =
  "`source` <> 'physical_id_stamp' or char_length(regexp_replace(coalesce(`reason`,''),'[[:space:]]','')) >= 8";

test("MariaDB 10.4 CHECK_CLAUSE representations match current definitions", () => {
  assert.equal(isCorrectCheck(stateCheck, mariadbCurrentState), true);
  assert.equal(isCorrectCheck(provenanceCheck, mariadbCurrentProvenance), true);
});

test("previous COALESCE/TRIM and legacy TRIM definitions remain recognized", () => {
  const previousState =
    "`status` = 'validated' and `validated_at` is not null and `validated_by_admin_id` is not null or " +
    "`status` <> 'validated' and `validated_at` is null and `validated_by_admin_id` is null and " +
    "coalesce(char_length(trim(`reason`)),0) >= 8";
  const legacyState =
    "`status` = 'validated' and `validated_at` is not null and `validated_by_admin_id` is not null or " +
    "`status` <> 'validated' and `validated_at` is null and `validated_by_admin_id` is null and " +
    "char_length(trim(`reason`)) >= 8";
  const previousProvenance =
    "`source` <> 'physical_id_stamp' or coalesce(char_length(trim(`reason`)),0) >= 8";
  const legacyProvenance =
    "`source` <> 'physical_id_stamp' or char_length(trim(`reason`)) >= 8";

  const previousCases = [
    [stateCheck, previousState],
    [stateCheck, legacyState],
    [provenanceCheck, previousProvenance],
    [provenanceCheck, legacyProvenance],
  ] as const;
  for (const [check, clause] of previousCases) {
    assert.equal(isSupportedCheck(check, clause), true);
    assert.equal(isCorrectCheck(check, clause), false);
  }
});

test("unsupported weaker clauses and unknown parenthesization remain fail-closed", () => {
  assert.equal(isSupportedCheck(stateCheck, mariadbCurrentState.replace(">= 8", ">= 7")), false);
  assert.equal(isSupportedCheck(stateCheck, `(${mariadbCurrentState})`), false);
  assert.notEqual(normalizeCheck(`(${mariadbCurrentState})`), normalizeCheck(mariadbCurrentState));
  assert.equal(
    isSupportedCheck(provenanceCheck, `${mariadbCurrentProvenance} or 1 = 1`),
    false,
  );
});
