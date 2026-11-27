import assert from "node:assert/strict";
import test from "node:test";
import {
  canTransitionTermStatus,
  isEligibleForTermValidation,
  validationMutationTarget,
} from "../src/lib/semester-validation";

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
