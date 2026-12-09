"use client";

import { ChevronLeft, ChevronRight, CheckSquare2, Loader2, Printer, Square, TriangleAlert, AlertCircle, CheckCircle2, RefreshCw, Image, FileText, UserRound, MapPin, Phone, Award } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import SelectField from "@/components/select-field";
import { Modal } from "@/components/modal";
import type { AdminTemplateConfig, CardValidationSnapshot } from "@/db/schema";
import { idCardDataFromApplication } from "@/lib/id-card-data";
import { GRADE_LEVELS, TRACK_STRANDS } from "@/lib/fields";
import { validationGridFor, type ValidationGridRow } from "@/lib/id-validation-grid";
import { isValidIssuanceAcademicProfile, type IssuanceAcademicProfile } from "@/lib/issuance-profile";
import { classifyBatchConflict } from "@/lib/batch-conflict";
import {
  acknowledgeCurrentRevision,
  areSelectedStudentsReviewed,
  isStudentReviewed,
  updatePreviewRevision,
} from "@/lib/print-review-state";

const MAX_BATCH_SIZE = 100;

type Row = {
  id: number;
  code: string;
  studentIdNumber: string;
  name: string;
  gradeLevel: string;
  trackStrand: string | null;
  validations: CardValidationSnapshot[];
  approvedAt: string | null;
};

type PreviewApplication = {
  applicationCode: string;
  studentIdNumber: string;
  firstName: string;
  middleName: string | null;
  lastName: string;
  suffix: string | null;
  gradeLevel: string;
  trackStrand: string | null;
  emergencyContactName: string;
  emergencyContactPhone: string;
  address: string;
  studentSignatureDataUrl: string | null;
  photoStorageKey: string | null;
};

type PreviewData = {
  application: PreviewApplication;
  validations: CardValidationSnapshot[];
  revision: string;
};

function defaultProfile(application: Row): IssuanceAcademicProfile {
  return {
    gradeLevel: application.gradeLevel,
    trackStrand:
      application.gradeLevel === "Grade 11" || application.gradeLevel === "Grade 12"
        ? application.trackStrand
        : null,
  };
}

async function fetchStudentPreview(
  applicationId: number,
  profile: IssuanceAcademicProfile,
  templateVersion: number,
): Promise<PreviewData> {
  const params = new URLSearchParams();
  params.set("gradeLevel", profile.gradeLevel);
  if (profile.trackStrand) params.set("trackStrand", profile.trackStrand);
  params.set("templateVersion", String(templateVersion));

  const response = await fetch(`/api/admin/applications/${applicationId}?${params}`, {
    cache: "no-store",
  });
  const data = (await response.json().catch(() => null)) as
    | {
        ok?: boolean;
        code?: string;
        error?: string;
        application?: PreviewApplication;
        validations?: CardValidationSnapshot[];
        revision?: string;
      }
    | null;
  if (!response.ok) {
    const err = new Error(data?.error || `Could not load the student preview (HTTP ${response.status}).`);
    (err as { code?: string }).code = data?.code;
    throw err;
  }
  if (!data?.ok || !data.application || !data.revision) {
    throw new Error(data?.error || "The server returned an invalid preview response.");
  }
  return {
    application: data.application,
    validations: data.validations ?? [],
    revision: data.revision,
  };
}

function ValidationTable({
  rows,
  outOfRange,
  issueYear,
}: {
  rows: ValidationGridRow[];
  outOfRange: CardValidationSnapshot[];
  issueYear: string;
}) {
  const hasValidated = rows.some((row) => row.firstSemester || row.secondSemester);
  return (
    <div>
      <table className="batch-print-validation-table" role="table">
        <thead>
          <tr>
            <th scope="col">School year</th>
            <th scope="col">First semester</th>
            <th scope="col">Second semester</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.schoolYear}>
              <td>{row.label}</td>
              <td>
                {row.firstSemester ? (
                  <span className="validated">Validated</span>
                ) : (
                  <span className="not-validated">Not validated</span>
                )}
              </td>
              <td>
                {row.secondSemester ? (
                  <span className="validated">Validated</span>
                ) : (
                  <span className="not-validated">Not validated</span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {outOfRange.length > 0 && (
        <p className="batch-print-out-of-range-warning" role="status">
          <AlertCircle className="inline h-3.5 w-3.5 mr-1.5" aria-hidden />
          {outOfRange.length} validation record{outOfRange.length === 1 ? "" : "s"} recorded outside
          the displayed card history (issue year {issueYear}) and will not appear on the card.
        </p>
      )}
      {!hasValidated && (
        <p className="batch-print-no-validations">
          <Info className="inline h-3.5 w-3.5 mr-1.5" aria-hidden />
          No validated semesters are recorded for this student. This does not prevent initial ID
          issuance.
        </p>
      )}
    </div>
  );
}

function Info({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
      <circle cx="12" cy="12" r="10" />
      <path d="M12 16v-4" />
      <path d="M12 8h.01" />
    </svg>
  );
}

/** Text-based student record review component. Replaces full card preview with structured data. */
function StudentRecordReview({
  applicationId,
  profile,
  template,
  templateVersion,
  previewGeneration,
  onRevisionChange,
  onPreviewState,
  onTemplateMismatch,
  onProfileChange,
}: {
  applicationId: number | null;
  profile: IssuanceAcademicProfile | null;
  template: AdminTemplateConfig;
  templateVersion: number;
  previewGeneration: number;
  onRevisionChange: (applicationId: number, revision: string | null) => void;
  onPreviewState: (applicationId: number, state: "loading" | "ready" | "error") => void;
  onTemplateMismatch: () => void;
  onProfileChange: (applicationId: number, change: Partial<IssuanceAcademicProfile>) => void;
}) {
  const [data, setData] = useState<PreviewApplication | null>(null);
  const [validations, setValidations] = useState<CardValidationSnapshot[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const requestId = useRef(0);

  useEffect(() => {
    if (applicationId === null || !profile) {
      if (applicationId !== null) onRevisionChange(applicationId, null);
      return;
    }
    const id = ++requestId.current;
    Promise.resolve().then(() => {
      setLoading(true);
      setError("");
      onPreviewState(applicationId, "loading");
      return fetchStudentPreview(applicationId, profile, templateVersion);
    }).then(({ application, validations: fetchedValidations, revision }) => {
      if (id !== requestId.current) return;
      setData(application);
      setValidations(fetchedValidations);
      setLoading(false);
      onRevisionChange(applicationId, revision);
      onPreviewState(applicationId, "ready");
    }).catch((err) => {
      if (id !== requestId.current) return;
      const code = (err as { code?: string }).code;
      if (code === "template_version_mismatch") {
        setError(err instanceof Error ? err.message : "Template version mismatch.");
        setLoading(false);
        onRevisionChange(applicationId, null);
        onPreviewState(applicationId, "error");
        onTemplateMismatch();
        return;
      }
      setError(err instanceof Error ? err.message : "Could not load the student preview.");
      setLoading(false);
      onRevisionChange(applicationId, null);
      onPreviewState(applicationId, "error");
    });
  }, [applicationId, profile, templateVersion, previewGeneration, onRevisionChange, onPreviewState, onTemplateMismatch]);

  if (applicationId === null || !profile) return null;
  if (error) {
    return (
      <div className="mb-3 rounded-md border border-[var(--danger)]/40 bg-[var(--danger)]/8 px-3 py-2 text-xs text-[var(--ink)]" role="alert">
        <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-[var(--danger)]" aria-hidden />
        {error}
      </div>
    );
  }
  if (loading) return <p className="text-xs text-muted">Loading student record…</p>;
  if (!data) return null;

  const cardData = idCardDataFromApplication(data, profile);
  const grid = validationGridFor(template.schoolYear, profile.gradeLevel, validations);
  const hasPhoto = Boolean(data.photoStorageKey);
  const hasSignature = Boolean(data.studentSignatureDataUrl);

  return (
    <div className="batch-print-student-details-inner flex flex-col gap-5" style={{ containerType: "inline-size" }}>
      {/* A. Student Identity */}
      <section className="batch-print-detail-section" aria-labelledby="identity-title">
        <h3 id="identity-title" className="batch-print-detail-section-title">
          <UserRound className="inline h-4 w-4 mr-2" aria-hidden /> Student Identity
        </h3>
        <div className="batch-print-detail-grid">
          <div className="batch-print-detail-field">
            <span className="batch-print-detail-label">Full Name</span>
            <span className="batch-print-detail-value font-semibold">{cardData.fullNameLine}</span>
          </div>
          <div className="batch-print-detail-field">
            <span className="batch-print-detail-label">Application / Control No.</span>
            <span className="batch-print-detail-value font-mono">{cardData.controlNo}</span>
          </div>
          <div className="batch-print-detail-field">
            <span className="batch-print-detail-label">Student ID / LRN</span>
            <span className="batch-print-detail-value font-mono">{cardData.studentIdNumber}</span>
          </div>
        </div>
      </section>

      {/* B. Academic Profile */}
      <section className="batch-print-detail-section" aria-labelledby="academic-title">
        <h3 id="academic-title" className="batch-print-detail-section-title">
          <Award className="inline h-4 w-4 mr-2" aria-hidden /> Academic Profile <span className="text-xs font-normal text-muted">(frozen for issuance)</span>
        </h3>
        <div className="batch-print-detail-grid">
          <div className="batch-print-detail-field">
            <label className="batch-print-detail-label" htmlFor={`review-grade-${applicationId}`}>Current Grade Level</label>
            <SelectField
              id={`review-grade-${applicationId}`}
              className="inp"
              value={profile.gradeLevel}
              onChange={(event) => {
                onProfileChange(applicationId, { gradeLevel: event.target.value as IssuanceAcademicProfile["gradeLevel"] });
              }}
            >
              {GRADE_LEVELS.map((gradeLevel) => (
                <option key={gradeLevel} value={gradeLevel} selected={gradeLevel === profile.gradeLevel}>
                  {gradeLevel}
                </option>
              ))}
            </SelectField>
          </div>
          <div className="batch-print-detail-field">
            <label className="batch-print-detail-label" htmlFor={`review-strand-${applicationId}`}>Track / Strand</label>
            <SelectField
              id={`review-strand-${applicationId}`}
              className="inp"
              value={profile.trackStrand ?? ""}
              onChange={(event) => {
                const value = event.target.value;
                onProfileChange(applicationId, { trackStrand: value || undefined });
              }}
              disabled={profile.gradeLevel !== "Grade 11" && profile.gradeLevel !== "Grade 12"}
            >
              <option value="">Select strand</option>
              {TRACK_STRANDS.map((strand) => (
                <option key={strand} value={strand} selected={strand === profile.trackStrand}>
                  {strand}
                </option>
              ))}
            </SelectField>
          </div>
          <div className="batch-print-detail-field full-width">
            <span className="batch-print-detail-label">Application Grade (original)</span>
            <span className="batch-print-detail-value">{data.gradeLevel}</span>
          </div>
          <div className="batch-print-detail-field full-width">
            <span className="batch-print-detail-label">Application Strand (original)</span>
            <span className="batch-print-detail-value">{data.trackStrand ?? "—"}</span>
          </div>
        </div>
        <p className="text-xs text-muted mt-2">
          Changes to grade or strand will invalidate this student&apos;s preview and require a fresh review.
        </p>
      </section>

      {/* C. Card Information Status */}
      <section className="batch-print-detail-section" aria-labelledby="card-info-title">
        <h3 id="card-info-title" className="batch-print-detail-section-title">
          <Image className="inline h-4 w-4 mr-2" aria-hidden="true" /> Card Information Status
        </h3>
        <div className="batch-print-detail-grid">
          <div className="batch-print-detail-field">
            <span className="batch-print-detail-label">Photo</span>
            <span className={`batch-print-detail-value ${hasPhoto ? "has-data" : "missing"}`}>
              {hasPhoto ? (
                <>
                  <CheckCircle2 className="inline h-3.5 w-3.5 mr-1" aria-hidden /> On file
                </>
              ) : (
                <>
                  <AlertCircle className="inline h-3.5 w-3.5 mr-1" aria-hidden /> Missing
                </>
              )}
            </span>
          </div>
          <div className="batch-print-detail-field">
            <span className="batch-print-detail-label">Student Signature</span>
            <span className={`batch-print-detail-value ${hasSignature ? "has-data" : "missing"}`}>
              {hasSignature ? (
                <>
                  <CheckCircle2 className="inline h-3.5 w-3.5 mr-1" aria-hidden /> On file
                </>
              ) : (
                <>
                  <AlertCircle className="inline h-3.5 w-3.5 mr-1" aria-hidden /> Not provided
                </>
              )}
            </span>
          </div>
        </div>
      </section>

      {/* D. Emergency Contact Information */}
      <section className="batch-print-detail-section" aria-labelledby="emergency-title">
        <h3 id="emergency-title" className="batch-print-detail-section-title">
          <Phone className="inline h-4 w-4 mr-2" aria-hidden /> Emergency Contact Information
        </h3>
        <div className="batch-print-detail-grid">
          <div className="batch-print-detail-field full-width">
            <span className="batch-print-detail-label">Contact Name</span>
            <span className="batch-print-detail-value">
              {data.emergencyContactName ? (
                <>
                  <UserRound className="inline h-3.5 w-3.5 mr-1" aria-hidden />
                  {data.emergencyContactName}
                </>
              ) : (
                <span className="missing">Not provided</span>
              )}
            </span>
          </div>
          <div className="batch-print-detail-field full-width">
            <span className="batch-print-detail-label">Contact Phone</span>
            <span className="batch-print-detail-value">
              {data.emergencyContactPhone ? (
                <>
                  <Phone className="inline h-3.5 w-3.5 mr-1" aria-hidden />
                  {data.emergencyContactPhone}
                </>
              ) : (
                <span className="missing">Not provided</span>
              )}
            </span>
          </div>
          <div className="batch-print-detail-field full-width">
            <span className="batch-print-detail-label">Registered Address</span>
            <span className="batch-print-detail-value">
              {data.address ? (
                <>
                  <MapPin className="inline h-3.5 w-3.5 mr-1" aria-hidden />
                  {data.address}
                </>
              ) : (
                <span className="missing">Not provided</span>
              )}
            </span>
          </div>
        </div>
      </section>

      {/* E. Semester Validation History */}
      <section className="batch-print-detail-section" aria-labelledby="validation-title">
        <h3 id="validation-title" className="batch-print-detail-section-title">
          <FileText className="inline h-4 w-4 mr-2" aria-hidden /> Semester Validation History
        </h3>
        <ValidationTable rows={grid.rows} outOfRange={grid.outOfRange} issueYear={template.schoolYear} />
      </section>
    </div>
  );
}

export default function PrintSelect({
  applications,
  csrfToken,
  template,
  templateVersion,
}: {
  applications: Row[];
  csrfToken: string;
  template: AdminTemplateConfig;
  templateVersion: number;
}) {
  const issueSchoolYear = template.schoolYear;
  const router = useRouter();
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [multiDialogOpen, setMultiDialogOpen] = useState(false);
  const [singleDialogOpen, setSingleDialogOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [profiles, setProfiles] = useState<Record<number, IssuanceAcademicProfile>>({});
  const [profilesConfirmed, setProfilesConfirmed] = useState(false);
  const [previewedStudentId, setPreviewedStudentId] = useState<number | null>(null);
  const [previewGeneration, setPreviewGeneration] = useState(0);
  const [previewRevisions, setPreviewRevisions] = useState<Map<number, string>>(new Map());
  const [reviewedRevisions, setReviewedRevisions] = useState<Map<number, string>>(new Map());
  const [previewStates, setPreviewStates] = useState<Map<number, "loading" | "ready" | "error">>(new Map());
  const previewRevisionsRef = useRef(previewRevisions);
  const reviewedRevisionsRef = useRef(reviewedRevisions);
  useEffect(() => { previewRevisionsRef.current = previewRevisions; }, [previewRevisions]);
  useEffect(() => { reviewedRevisionsRef.current = reviewedRevisions; }, [reviewedRevisions]);
  const requestInFlight = useRef(false);

  const selectableApplications = applications.slice(0, MAX_BATCH_SIZE);
  const allSelected =
    selectableApplications.length > 0 &&
    selectableApplications.every((application) => selected.has(application.id));
  const selectedRows = useMemo(
    () => applications.filter((a) => selected.has(a.id)),
    [applications, selected],
  );
  const profilesValid = selectedRows.every((application) =>
    isValidIssuanceAcademicProfile(
      profiles[application.id] ?? {
        gradeLevel: application.gradeLevel,
        trackStrand: application.gradeLevel === "Grade 11" || application.gradeLevel === "Grade 12"
          ? application.trackStrand
          : null,
      },
    ),
  );

  const selectedIds = selectedRows.map((r) => r.id);

  const reviewedCount = selectedRows.filter((r) =>
    isStudentReviewed(previewRevisions, reviewedRevisions, r.id),
  ).length;
  const allReviewed = areSelectedStudentsReviewed(selectedIds, previewRevisions, reviewedRevisions);
  const allRevisionsLoaded = selectedRows.every((r) => previewRevisions.has(r.id));

  const beginConfirmation = () => {
    setError("");
    setProfiles(
      Object.fromEntries(
        selectedRows.map((application) => [
          application.id,
          {
            gradeLevel: application.gradeLevel,
            trackStrand:
              application.gradeLevel === "Grade 11" || application.gradeLevel === "Grade 12"
                ? application.trackStrand
                : null,
          },
        ]),
      ),
    );
    setProfilesConfirmed(false);
    setPreviewRevisions(new Map());
    setReviewedRevisions(new Map());
    setPreviewStates(new Map());
    setPreviewGeneration(0);
    setPreviewedStudentId(selectedRows[0]?.id ?? null);
    setMultiDialogOpen(true);
    setSingleDialogOpen(false);
  };

  const updateProfile = (
    applicationId: number,
    change: Partial<IssuanceAcademicProfile>,
  ) => {
    setProfiles((current) => ({
      ...current,
      [applicationId]: { ...current[applicationId], ...change },
    }));
    setProfilesConfirmed(false);
    setPreviewRevisions((prev) => {
      const next = new Map(prev);
      next.delete(applicationId);
      return next;
    });
    setReviewedRevisions((prev) => {
      const next = new Map(prev);
      next.delete(applicationId);
      return next;
    });
    setPreviewStates((prev) => {
      const next = new Map(prev);
      next.delete(applicationId);
      return next;
    });
  };

  const handleProfileChange = useCallback(
    (applicationId: number, change: Partial<IssuanceAcademicProfile>) => {
      updateProfile(applicationId, change);
      // Clear strand when moving to a JHS grade
      if (change.gradeLevel && change.gradeLevel !== "Grade 11" && change.gradeLevel !== "Grade 12") {
        updateProfile(applicationId, { trackStrand: null });
      }
      // Trigger a fresh server preview for the updated profile
      setPreviewGeneration((g) => g + 1);
    },
    [],
  );

  const toggle = (id: number) => {
    if (!selected.has(id) && selected.size >= MAX_BATCH_SIZE) {
      setError(`A print batch can contain up to ${MAX_BATCH_SIZE} cards. Create a batch before selecting more.`);
      return;
    }
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
    setPreviewRevisions((prev) => {
      const next = new Map(prev);
      next.delete(id);
      return next;
    });
    setReviewedRevisions((prev) => {
      const next = new Map(prev);
      next.delete(id);
      return next;
    });
    setPreviewStates((prev) => {
      const next = new Map(prev);
      next.delete(id);
      return next;
    });
  };

  const toggleAll = () => {
    setError("");
    setSelected((prev) =>
      allSelected ? new Set() : new Set(selectableApplications.map((a) => a.id)),
    );
    setPreviewRevisions(new Map());
    setReviewedRevisions(new Map());
    setPreviewStates(new Map());
    setPreviewGeneration(0);
  };

  function selectStudent(id: number) {
    setPreviewedStudentId(id);
    setMultiDialogOpen(false);
    setSingleDialogOpen(true);
  }

  const handleRevisionChange = useCallback(
    (applicationId: number, revision: string | null) => {
      const result = updatePreviewRevision(
        previewRevisionsRef.current,
        reviewedRevisionsRef.current,
        applicationId,
        revision,
      );
      previewRevisionsRef.current = result.previewRevisions;
      reviewedRevisionsRef.current = result.reviewedRevisions;
      setPreviewRevisions(result.previewRevisions);
      setReviewedRevisions(result.reviewedRevisions);
    },
    [],
  );

  const handlePreviewState = useCallback((applicationId: number, state: "loading" | "ready" | "error") => {
    setPreviewStates((prev) => new Map(prev).set(applicationId, state));
  }, []);

  const acknowledgeCurrentStudent = () => {
    if (!currentStudent || !currentRevision || previewStates.get(currentStudent.id) !== "ready") return;
    setReviewedRevisions((prev) => acknowledgeCurrentRevision(previewRevisions, prev, currentStudent.id));
  };

  const handleTemplateMismatch = useCallback(() => {
    setError("The ID template changed after Batch Printing was opened. Refresh the Batch Printing page and reopen the confirmation dialog before continuing.");
  }, []);

  const refreshPreview = (applicationId: number) => {
    setPreviewGeneration((g) => g + 1);
    setPreviewRevisions((prev) => {
      const next = new Map(prev);
      next.delete(applicationId);
      return next;
    });
    setReviewedRevisions((prev) => {
      const next = new Map(prev);
      next.delete(applicationId);
      return next;
    });
    setPreviewStates((prev) => new Map(prev).set(applicationId, "loading"));
  };

  const refreshAllPreviews = () => {
    setPreviewGeneration((g) => g + 1);
    setPreviewRevisions(new Map());
    setReviewedRevisions(new Map());
    setPreviewStates(new Map());
  };

  async function createBatch() {
    if (busy || requestInFlight.current) return;
    if (selected.size === 0 || selected.size > MAX_BATCH_SIZE) {
      setError(`Select between 1 and ${MAX_BATCH_SIZE} approved applications.`);
      return;
    }
    if (!profilesConfirmed || !profilesValid) {
      setError("Confirm a valid current grade and strand for every selected student.");
      return;
    }
    if (!allRevisionsLoaded || !allReviewed) {
      setError("Preview and review every selected student before creating the batch.");
      return;
    }
    const missingRevisionCodes = selectedRows
      .filter((application) => previewRevisions.get(application.id) === undefined)
      .map((application) => application.code);
    if (missingRevisionCodes.length > 0) {
      setError(
        `Missing preview revision for: ${missingRevisionCodes.slice(0, 5).join(", ")}${missingRevisionCodes.length > 5 ? "…" : ""}. Please refresh the previews and try again.`,
      );
      return;
    }
    const missingReviewCodes = selectedRows
      .filter((application) => {
        const revision = previewRevisions.get(application.id);
        return revision === undefined || reviewedRevisions.get(application.id) !== revision;
      })
      .map((application) => application.code);
    if (missingReviewCodes.length > 0) {
      setError(
        `Missing review for: ${missingReviewCodes.slice(0, 5).join(", ")}${missingReviewCodes.length > 5 ? "…" : ""}. Please review each student's record before creating the batch.`,
      );
      return;
    }
    if (typeof templateVersion !== "number" || !Number.isInteger(templateVersion) || templateVersion <= 0 || !Number.isSafeInteger(templateVersion)) {
      setError("Template version is invalid. Refresh the Batch Printing page and try again.");
      return;
    }
    requestInFlight.current = true;
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/admin/batches", {
        method: "POST",
        headers: { "content-type": "application/json", "x-csrf-token": csrfToken },
        body: JSON.stringify({
          ids: [...selected],
          profilesConfirmed,
          profiles: selectedRows.map((application) => ({
            applicationId: application.id,
            ...profiles[application.id],
          })),
          previewRevisions: Object.fromEntries(
            selectedRows.map((application) => [application.id, previewRevisions.get(application.id)]),
          ),
          templateVersion,
        }),
      });
      const data = (await res.json().catch(() => null)) as
        | {
            ok?: boolean;
            batchId?: number;
            error?: string;
            staleApplicationCodes?: string[];
            code?: string;
          }
        | null;
      if ((res.status === 201 || res.ok) && data?.ok && data.batchId) {
        router.push(`/admin/print/${data.batchId}`);
        router.refresh();
        return;
      }
      if (res.status === 409) {
        const classification = classifyBatchConflict(data ?? {});
        if (classification.kind === "stale_preview") {
          // Genuine stale-preview conflict — keep dialog open, invalidate affected students only
          setError(
            `One or more records changed after preview. Please refresh and re-review: ${classification.staleCodes
              .slice(0, 5)
              .join(", ")}${classification.staleCodes.length > 5 ? "…" : ""}`,
          );
          setPreviewRevisions((prev) => {
            const next = new Map(prev);
            for (const code of classification.staleCodes) {
              const app = selectedRows.find((r) => r.code === code);
              if (app) next.delete(app.id);
            }
            return next;
          });
          setReviewedRevisions((current) => {
            const next = new Map(current);
            for (const code of classification.staleCodes) {
              const app = selectedRows.find((r) => r.code === code);
              if (app) next.delete(app.id);
            }
            return next;
          });
          // Dialog stays open — affected students can be previewed again
          return;
        }
        if (classification.kind === "template_mismatch") {
          setError(data?.error || "The ID template changed after Batch Printing was opened. Refresh the Batch Printing page and reopen the confirmation dialog before continuing.");
          setMultiDialogOpen(false);
          return;
        }
        // Other 409 conflicts — show actual server error, close dialog
        setError(data?.error || "Batch creation was rejected. Refresh and try again.");
        setMultiDialogOpen(false);
        router.refresh();
        return;
      }
      setError(data?.error || "Batch creation failed. Refresh and try again.");
      setMultiDialogOpen(false);
      router.refresh();
    } catch {
      setError("Connection was interrupted. Refresh the batch list before retrying; some selected records may already have been processed.");
      setMultiDialogOpen(false);
      router.refresh();
    } finally {
      requestInFlight.current = false;
      setBusy(false);
    }
  }

  const currentStudent =
    previewedStudentId === null
      ? null
      : (selectedRows.find((r) => r.id === previewedStudentId) ?? null);
  const currentProfile =
    currentStudent === null
      ? null
      : (profiles[currentStudent.id] ?? defaultProfile(currentStudent));
  const currentRevision = currentStudent ? previewRevisions.get(currentStudent.id) ?? null : null;
  const currentIsReviewed = currentStudent ? isStudentReviewed(previewRevisions, reviewedRevisions, currentStudent.id) : false;

  const previewIndex = previewedStudentId === null ? -1 : selectedIds.indexOf(previewedStudentId);
  const hasPrev = previewIndex > 0;
  const hasNext = previewIndex >= 0 && previewIndex < selectedIds.length - 1;

  // Determine review status for each selected student
  const getReviewStatus = (studentId: number) => {
    const revision = previewRevisions.get(studentId);
    if (revision !== undefined) return isStudentReviewed(previewRevisions, reviewedRevisions, studentId) ? "reviewed" : "not-reviewed";
    if (previewStates.get(studentId) === "loading") return "preview-loading";
    if (previewStates.get(studentId) === "error") return "preview-error";
    return "not-reviewed";
  };

  return (
    <section>
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--line)] bg-[var(--card)]/60 px-5 py-3.5">
        <div>
          <h2 className="flex items-center gap-2 text-sm font-bold text-[var(--ink)]">
            <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-[var(--academic-blue)]/12 text-[var(--academic-blue)]">
              <Printer className="h-3.5 w-3.5" aria-hidden />
            </span>
            Eligible Records — Approved
          </h2>
          <p className="text-muted mt-1 text-xs">
            {applications.length} approved application{applications.length === 1 ? "" : "s"} available ·{" "}
            {selected.size} of {MAX_BATCH_SIZE} selected
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn btn-outline btn-sm" onClick={toggleAll} disabled={applications.length === 0 || busy}>
            {allSelected ? <Square className="h-4 w-4" aria-hidden /> : <CheckSquare2 className="h-4 w-4" aria-hidden />}
            {allSelected ? "Clear selection" : `Select first ${Math.min(MAX_BATCH_SIZE, applications.length)}`}
          </button>
          <button
            type="button"
            className="btn btn-gold btn-sm"
            disabled={selected.size === 0 || busy}
            onClick={beginConfirmation}
          >
            <Printer className="h-4 w-4" aria-hidden /> Print batch ({selected.size})
          </button>
        </div>
      </div>

      {error && (
        <div
          className="mx-5 mt-3 flex items-start gap-2 rounded-lg border border-[var(--danger)]/40 bg-[var(--danger)]/8 px-3 py-2 text-xs text-[var(--ink)]"
          role="alert"
        >
          <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-[var(--danger)]" aria-hidden />
          <span>{error}</span>
        </div>
      )}

      {applications.length === 0 ? (
        <div className="px-6 py-16 text-center">
          <div className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-[var(--field-bg)] border border-[var(--line)] text-muted">
            <Printer className="h-7 w-7" />
          </div>
          <p className="font-bold text-base text-[var(--ink)]">Nothing waiting to print</p>
          <p className="text-muted mt-1 text-xs max-w-sm mx-auto">
            No approved applications are queued for printing. Approve applications from the review queue first.
          </p>
        </div>
      ) : (
        <div className="max-h-[52vh] overflow-y-auto overflow-x-auto">
          <table className="tbl">
            <thead className="sticky top-0" style={{ background: "var(--elevated)" }}>
              <tr>
                <th className="w-10">
                  <span className="sr-only">Select</span>
                </th>
                <th>Control No.</th>
                <th>Student ID / LRN</th>
                <th>Student Name</th>
                <th>Grade</th>
                <th>Approved</th>
              </tr>
            </thead>
            <tbody>
              {applications.map((a) => (
                <tr key={a.id}>
                  <td>
                    <input
                      type="checkbox"
                      className="h-4 w-4"
                      checked={selected.has(a.id)}
                      onChange={() => toggle(a.id)}
                      disabled={!selected.has(a.id) && selected.size >= MAX_BATCH_SIZE}
                      aria-label={`Select ${a.name} (${a.code})`}
                    />
                  </td>
                  <td className="font-mono text-xs font-bold">{a.code}</td>
                  <td className="font-mono text-xs">{a.studentIdNumber}</td>
                  <td className="max-w-[240px] truncate">{a.name}</td>
                  <td className="whitespace-nowrap">{a.gradeLevel}</td>
                  <td className="text-muted whitespace-nowrap text-xs">
                    {a.approvedAt ? new Date(a.approvedAt).toLocaleDateString("en-PH", { month: "short", day: "2-digit", year: "numeric" }) : "—"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Multi-record dialog — overview of all selected students */}
      {multiDialogOpen && (
        <Modal
          isOpen={multiDialogOpen}
          onClose={() => { setMultiDialogOpen(false); setSingleDialogOpen(false); setError(""); }}
          title="Confirm Batch Print"
          size="xl"
          panelClassName="batch-print-review-modal modal-header-centered"
          preventCloseWhileBusy={busy}
          showCloseButton={true}
          headerContent={
            <div className="batch-print-review-header">
              <div className="batch-print-review-header-info">
                <div className="batch-print-review-stats">
                  <span className="batch-print-review-stat">
                    <span className="batch-print-review-stat-value">{selected.size}</span>
                    <span>students selected</span>
                  </span>
                  <span className="batch-print-review-stat-separator" aria-hidden>·</span>
                  <span className="batch-print-review-stat">
                    <span className="batch-print-review-stat-value text-[var(--success)]">{reviewedCount}</span>
                    <span className="batch-print-review-stat-separator">of</span>
                    <span>{selectedRows.length}</span>
                    <span>reviewed</span>
                  </span>
                  <span className="batch-print-review-stat-separator" aria-hidden>·</span>
                  <span className="batch-print-review-stat">
                    Issue year <span className="batch-print-review-stat-value">{issueSchoolYear}</span>
                  </span>
                </div>
                <span className="batch-print-review-template">Template v{templateVersion}</span>
              </div>
              {selectedRows.length > 0 && reviewedCount < selectedRows.length && (
                <p className="text-xs text-muted">
                  {selectedRows.length - reviewedCount} student{selectedRows.length - reviewedCount === 1 ? "" : "s"} still need review
                </p>
              )}
            </div>
          }
          footer={
            <footer className="batch-print-review-footer">
              <label className="flex items-start gap-2 text-xs leading-relaxed cursor-pointer flex-1 min-w-[280px]">
                <input
                  type="checkbox"
                  className="mt-0.5 h-4 w-4"
                  checked={profilesConfirmed}
                  onChange={(event) => setProfilesConfirmed(event.target.checked)}
                  disabled={!profilesValid}
                />
                <span>
                  I verified each displayed grade and SHS strand against official school enrollment information. These values will be frozen for this card issuance.
                </span>
              </label>
              <button type="button" className="btn btn-outline" onClick={() => { setMultiDialogOpen(false); setSingleDialogOpen(false); setError(""); }} disabled={busy}>
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-gold"
                onClick={createBatch}
                disabled={busy || !profilesConfirmed || !profilesValid || !allRevisionsLoaded || !allReviewed}
              >
                {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Printer className="h-4 w-4" aria-hidden />}
                Confirm & Print
              </button>
            </footer>
          }
        >
          <div className="batch-print-student-list-full" style={{ containerType: "inline-size" }}>
            <div className="batch-print-student-list-header">Students to Review</div>
            <div className="batch-print-student-list-items" aria-label="Select a student to review">
              {selectedRows.map((r) => {
                const status = getReviewStatus(r.id);
                const isActive = previewedStudentId === r.id;
                return (
                  <button
                    key={r.id}
                    type="button"
                    className={`batch-print-student-list-item ${isActive ? "active" : ""} ${status}`}
                    onClick={() => {
                      setMultiDialogOpen(false);
                      setSingleDialogOpen(true);
                      setPreviewedStudentId(r.id);
                    }}
                    aria-current={isActive ? "true" : undefined}
                    aria-label={`${r.name} (${r.code}) - ${status === "reviewed" ? "Reviewed" : status === "preview-loading" ? "Preview loading" : status === "preview-error" ? "Preview unavailable" : "Not reviewed"}`}
                  >
                    <span className="batch-print-student-list-item-name truncate">{r.name}</span>
                    <div className="batch-print-student-list-item-meta">
                      <span className="batch-print-student-list-item-code">{r.code}</span>
                      <span className="batch-print-student-list-item-grade">{r.gradeLevel}</span>
                      <span className={`batch-print-student-list-item-status ${status}`}>
                        {status === "reviewed" && <CheckCircle2 className="h-3 w-3" aria-hidden />}
                        {status === "preview-error" && <AlertCircle className="h-3 w-3" aria-hidden />}
                        {status === "preview-loading" && <Loader2 className="h-3 w-3 animate-spin" aria-hidden />}
                        {status === "not-reviewed" && <span aria-hidden>•</span>}
                        {status === "reviewed" && "Reviewed"}
                        {status === "preview-loading" && "Preview loading"}
                        {status === "preview-error" && "Preview unavailable"}
                        {status === "not-reviewed" && "Not reviewed"}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        </Modal>
      )}

      {/* Single record dialog — detailed view of one student */}
      {singleDialogOpen && (
        <Modal
          isOpen={singleDialogOpen}
          onClose={() => { setSingleDialogOpen(false); setMultiDialogOpen(true); setError(""); }}
          title="Student Record"
          size="xl"
          panelClassName="batch-print-review-modal"
          preventCloseWhileBusy={busy}
          showCloseButton={true}
          headerContent={
            <div className="batch-print-review-header">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  className="btn btn-outline"
                  onClick={() => { setSingleDialogOpen(false); setMultiDialogOpen(true); }}
                  disabled={busy}
                >
                  <ChevronLeft className="h-4 w-4" aria-hidden /> Back to overview
                </button>
                {currentStudent && (
                  <div className="flex flex-col ml-2">
                    <span className="font-mono font-semibold text-xs">{currentStudent.code}</span>
                    <span className="text-sm font-semibold text-[var(--ink)] truncate max-w-xs">{currentStudent.name}</span>
                  </div>
                )}
              </div>
            </div>
          }
          footer={
            <footer className="batch-print-review-footer">
              <label className="flex items-start gap-2 text-xs leading-relaxed cursor-pointer flex-1 min-w-[280px]">
                <input
                  type="checkbox"
                  className="mt-0.5 h-4 w-4"
                  checked={profilesConfirmed}
                  onChange={(event) => setProfilesConfirmed(event.target.checked)}
                  disabled={!profilesValid}
                />
                <span>
                  I verified each displayed grade and SHS strand against official school enrollment information. These values will be frozen for this card issuance.
                </span>
              </label>
              <button type="button" className="btn btn-outline" onClick={() => { setSingleDialogOpen(false); setMultiDialogOpen(false); setError(""); }} disabled={busy}>
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-gold"
                onClick={createBatch}
                disabled={busy || !profilesConfirmed || !profilesValid || !allRevisionsLoaded || !allReviewed}
              >
                {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Printer className="h-4 w-4" aria-hidden />}
                Confirm & Print
              </button>
            </footer>
          }
        >
          <div className="batch-print-review-workspace" style={{ containerType: "inline-size" }}>
            <div className="flex items-center gap-3 mb-3 border-b border-[var(--line)] pb-2">
              <button
                type="button"
                className="btn btn-outline"
                disabled={!hasPrev || busy}
                onClick={() => selectStudent(selectedIds[previewIndex - 1])}
              >
                <ChevronLeft className="h-4 w-4" aria-hidden /> Previous
              </button>
              <button
                type="button"
                className="btn btn-outline"
                onClick={refreshAllPreviews}
                disabled={busy || selectedRows.length === 0}
                aria-label="Refresh all previews"
              >
                <RefreshCw className="h-4 w-4" aria-hidden />
              </button>
              <button
                type="button"
                className="btn btn-outline"
                disabled={!hasNext || busy}
                onClick={() => selectStudent(selectedIds[previewIndex + 1])}
              >
                Next <ChevronRight className="h-4 w-4" aria-hidden />
              </button>
            </div>

            {currentStudent && (
              <div className="flex items-center gap-2 mb-3">
                <span className="font-mono font-semibold text-xs">{currentStudent.code}</span>
                <span className="text-sm font-semibold text-[var(--ink)] truncate max-w-xs">{currentStudent.name}</span>
                {currentStudent.approvedAt && (
                  <span className="text-xs text-muted">
                    Approved {new Date(currentStudent.approvedAt).toLocaleDateString("en-PH", { month: "short", day: "2-digit", year: "numeric" })}
                  </span>
                )}
              </div>
            )}

            {/* keyed so the review remounts (and refetches) when the student changes */}
            <StudentRecordReview
              key={String(previewedStudentId)}
              applicationId={currentStudent?.id ?? null}
              profile={currentProfile}
              template={template}
              templateVersion={templateVersion}
              previewGeneration={previewGeneration}
              onRevisionChange={handleRevisionChange}
              onPreviewState={handlePreviewState}
              onTemplateMismatch={handleTemplateMismatch}
              onProfileChange={handleProfileChange}
            />

            {currentStudent && currentRevision && previewStates.get(currentStudent.id) === "ready" && !currentIsReviewed && (
              <label className="batch-print-student-verification">
                <input type="checkbox" checked={false} onChange={acknowledgeCurrentStudent} disabled={busy} />
                <span>
                  I checked this student’s displayed personal information, current academic profile,
                  emergency-contact details, and semester-validation history against official school records.
                </span>
              </label>
            )}
            {currentStudent && currentRevision && currentIsReviewed && (
              <p className="mt-2 text-xs text-[var(--success)]" role="status">
                Verification recorded for the currently loaded preview revision.
              </p>
            )}
          </div>
        </Modal>
      )}
    </section>
  );
}
