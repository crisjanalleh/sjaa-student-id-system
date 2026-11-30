export type RevisionMap = Map<number, string>;

export function isStudentReviewed(
  previewRevisions: RevisionMap,
  reviewedRevisions: RevisionMap,
  applicationId: number,
): boolean {
  const revision = previewRevisions.get(applicationId);
  return revision !== undefined && reviewedRevisions.get(applicationId) === revision;
}

export function areSelectedStudentsReviewed(
  selectedIds: number[],
  previewRevisions: RevisionMap,
  reviewedRevisions: RevisionMap,
): boolean {
  return selectedIds.length > 0 && selectedIds.every((id) =>
    isStudentReviewed(previewRevisions, reviewedRevisions, id),
  );
}

export function acknowledgeCurrentRevision(
  previewRevisions: RevisionMap,
  reviewedRevisions: RevisionMap,
  applicationId: number,
): RevisionMap {
  const revision = previewRevisions.get(applicationId);
  if (!revision) return reviewedRevisions;
  const next = new Map(reviewedRevisions);
  next.set(applicationId, revision);
  return next;
}

export function updatePreviewRevision(
  previewRevisions: RevisionMap,
  reviewedRevisions: RevisionMap,
  applicationId: number,
  revision: string | null,
): { previewRevisions: RevisionMap; reviewedRevisions: RevisionMap } {
  const nextPreviews = new Map(previewRevisions);
  const nextReviews = new Map(reviewedRevisions);
  const previousRevision = nextPreviews.get(applicationId);
  if (revision) nextPreviews.set(applicationId, revision);
  else nextPreviews.delete(applicationId);
  if (!revision || previousRevision !== revision) nextReviews.delete(applicationId);
  return { previewRevisions: nextPreviews, reviewedRevisions: nextReviews };
}
