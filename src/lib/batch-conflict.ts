export type BatchConflictClassification =
  | { kind: "stale_preview"; staleCodes: string[] }
  | { kind: "template_mismatch" }
  | { kind: "other"; error: string };

export type BatchConflictResponse = {
  code?: string;
  error?: string;
  staleApplicationCodes?: string[];
};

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
