export type TermStatus = "draft" | "open" | "closed";
export type TermValidationStatus = "validated" | "not_enrolled" | "exempt" | "revoked";
export type ValidationAction = TermValidationStatus | "correct";

export function canTransitionTermStatus(current: TermStatus, next: TermStatus): boolean {
  return (current === "draft" && next === "open") || (current === "open" && next === "closed");
}

export function isEligibleForTermValidation(
  status: string,
  deletedAt: Date | null,
): boolean {
  return deletedAt === null && ["approved", "printed", "claimed"].includes(status);
}

export function canCorrectHistoricalValidation(
  termStatus: TermStatus,
  validationStatus: TermValidationStatus | null,
): boolean {
  return termStatus === "closed" &&
    (validationStatus === "not_enrolled" || validationStatus === "exempt" || validationStatus === "revoked");
}

export function isCanonicalValidationVersion(value: unknown): value is string {
  return typeof value === "string" &&
    Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString() === value;
}

export function validationVersionMatches(
  currentUpdatedAt: Date | null,
  expectedUpdatedAt: string | null,
): boolean {
  return currentUpdatedAt === null
    ? expectedUpdatedAt === null
    : expectedUpdatedAt !== null && currentUpdatedAt.toISOString() === expectedUpdatedAt;
}

export function validationMutationTarget(
  action: ValidationAction,
  current: TermValidationStatus | null,
):
  | { ok: true; nextStatus: TermValidationStatus }
  | { ok: false; reason: "missing_validation" | "not_validated" | "already_validated" } {
  if (action === "correct") {
    return current
      ? { ok: true, nextStatus: current }
      : { ok: false, reason: "missing_validation" };
  }
  if (action === "revoked" && current !== "validated") {
    return { ok: false, reason: "not_validated" };
  }
  if (action === "validated" && current === "validated") {
    return { ok: false, reason: "already_validated" };
  }
  return { ok: true, nextStatus: action };
}
