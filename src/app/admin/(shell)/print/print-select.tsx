"use client";

import { ChevronLeft, ChevronRight, CheckSquare2, Loader2, Printer, Square, TriangleAlert } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import SelectField from "@/components/select-field";
import type { AdminTemplateConfig, CardValidationSnapshot } from "@/db/schema";
import { ScaledIdCard } from "@/components/id-card";
import { idCardDataFromApplication } from "@/lib/id-card-data";
import { GRADE_LEVELS, TRACK_STRANDS } from "@/lib/fields";
import { validationGridFor, type ValidationGridRow } from "@/lib/id-validation-grid";
import { isValidIssuanceAcademicProfile, type IssuanceAcademicProfile } from "@/lib/issuance-profile";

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

function defaultProfile(application: Row): IssuanceAcademicProfile {
  return {
    gradeLevel: application.gradeLevel,
    trackStrand:
      application.gradeLevel === "Grade 11" || application.gradeLevel === "Grade 12"
        ? application.trackStrand
        : null,
  };
}

async function fetchStudentPreview(applicationId: number): Promise<PreviewApplication> {
  const response = await fetch(`/api/admin/applications/${applicationId}`, { cache: "no-store" });
  if (!response.ok) {
    throw new Error(`Could not load the student preview (HTTP ${response.status}).`);
  }
  const data = (await response.json()) as
    | { ok?: boolean; error?: string; application?: PreviewApplication }
    | null;
  if (!data?.ok || !data.application) {
    throw new Error(data?.error || "The server returned an invalid preview response.");
  }
  return data.application;
}

function ValidationSummary({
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
    <section
      className="rounded-lg border p-3 bg-[var(--elevated)]"
      style={{ borderColor: "var(--line)" }}
    >
      <h4 className="text-xs font-bold text-[var(--ink)] mb-2">Validation summary</h4>
      <table className="text-xs w-full">
        <thead>
          <tr>
            <th className="text-left text-muted">School year</th>
            <th className="text-left text-muted">First semester</th>
            <th className="text-left text-muted">Second semester</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.schoolYear} className="border-t" style={{ borderColor: "var(--line)" }}>
              <td className="py-1">{row.label}</td>
              <td className="py-1">
                {row.firstSemester ? (
                  <span className="text-[var(--success)]">Validated</span>
                ) : (
                  "Not validated"
                )}
              </td>
              <td className="py-1">
                {row.secondSemester ? (
                  <span className="text-[var(--success)]">Validated</span>
                ) : (
                  "Not validated"
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {outOfRange.length > 0 && (
        <p className="mt-2 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-800" role="status">
          {outOfRange.length} validation record{outOfRange.length === 1 ? "" : "s"} recorded outside
          the displayed card history (issue year {issueYear}) and will not appear on the card.
        </p>
      )}
      {!hasValidated && (
        <p className="mt-2 text-xs text-muted">
          No validated semesters are recorded for this student. This does not prevent initial ID
          issuance.
        </p>
      )}
    </section>
  );
}

/** Renders the live ID card preview for one application.
 *
 * Remounts when `applicationId` changes (via `key` in the caller) so a previous
 * student's card data is never shown while a different student is selected.
 * Card data is fetched lazily for this student only; signature data is never
 * downloaded for unselected applications.
 */
function StudentPreviewCard({
  applicationId,
  profile,
  validations,
  template,
}: {
  applicationId: number | null;
  profile: IssuanceAcademicProfile | null;
  validations: CardValidationSnapshot[];
  template: AdminTemplateConfig;
}) {
  const [data, setData] = useState<PreviewApplication | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const requestId = useRef(0);

  useEffect(() => {
    if (applicationId === null) return;
    const id = ++requestId.current;
    fetchStudentPreview(applicationId)
      .then((application) => {
        if (id !== requestId.current) return;
        setData(application);
        setLoading(false);
      })
      .catch((err) => {
        if (id !== requestId.current) return;
        setError(err instanceof Error ? err.message : "Could not load the student preview.");
        setLoading(false);
      });
  }, [applicationId]);

  if (applicationId === null || !profile) return null;
  if (error) {
    return (
      <p className="mb-3 rounded-md border border-[var(--danger)]/40 bg-[var(--danger)]/8 px-3 py-2 text-xs text-[var(--ink)]" role="alert">
        <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-[var(--danger)]" aria-hidden />
        {error}
      </p>
    );
  }
  if (loading) return <p className="text-xs text-muted">Loading card preview…</p>;
  if (!data) return null;

  const cardData = idCardDataFromApplication(data, profile);
  const photoUrl = data.photoStorageKey ? `/api/admin/applications/${applicationId}/photo` : null;
  const grid = validationGridFor(template.schoolYear, profile.gradeLevel, validations);

  return (
    <section className="mt-4 rounded-xl border p-4 bg-[var(--card)]/50" style={{ borderColor: "var(--line)" }} aria-labelledby="preview-title">
      <h3 id="preview-title" className="text-sm font-bold text-[var(--ink)] mb-2">
        ID Card Preview
      </h3>
      <p className="text-muted text-xs mb-3">
        Inspect the actual card for each selected student before creating the batch.
      </p>

      <div className="grid gap-4 lg:grid-cols-2 items-start">
        <div className="flex flex-col items-center min-w-0">
          <p className="text-xs text-muted mb-1">Front</p>
          <ScaledIdCard
            scale={1.2}
            variant="front"
            data={cardData}
            template={template}
            photoUrl={photoUrl}
          />
        </div>
        <div className="flex flex-col items-center min-w-0">
          <p className="text-xs text-muted mb-1">Back — validation grid</p>
          <ScaledIdCard
            scale={1.2}
            variant="back"
            data={cardData}
            template={template}
            photoUrl={photoUrl}
            validations={validations}
          />
        </div>
      </div>
      <ValidationSummary rows={grid.rows} outOfRange={grid.outOfRange} issueYear={template.schoolYear} />
    </section>
  );
}

export default function PrintSelect({
  applications,
  csrfToken,
  template,
}: {
  applications: Row[];
  csrfToken: string;
  template: AdminTemplateConfig;
}) {
  const issueSchoolYear = template.schoolYear;
  const router = useRouter();
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [profiles, setProfiles] = useState<Record<number, IssuanceAcademicProfile>>({});
  const [profilesConfirmed, setProfilesConfirmed] = useState(false);
  const [previewedStudentId, setPreviewedStudentId] = useState<number | null>(null);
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
  const outOfRangeRecords = selectedRows.flatMap((application) => {
    const profile = profiles[application.id] ?? {
      gradeLevel: application.gradeLevel,
      trackStrand: application.trackStrand,
    };
    return validationGridFor(issueSchoolYear, profile.gradeLevel, application.validations)
      .outOfRange.map((validation) => ({
        code: application.code,
        schoolYear: validation.schoolYear,
        semester: validation.semester,
        status: validation.status,
      }));
  });

  const selectedIds = selectedRows.map((r) => r.id);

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
    setPreviewedStudentId(selectedRows[0]?.id ?? null);
    setConfirmOpen(true);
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
  };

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
  };

  const toggleAll = () => {
    setError("");
    setSelected((prev) =>
      allSelected ? new Set() : new Set(selectableApplications.map((a) => a.id)),
    );
  };

  function selectStudent(id: number) {
    setPreviewedStudentId(id);
  }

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
        }),
      });
      const data = (await res.json().catch(() => null)) as
        | { ok?: boolean; batchId?: number; error?: string }
        | null;
      if ((res.status === 201 || res.ok) && data?.ok && data.batchId) {
        router.push(`/admin/print/${data.batchId}`);
        router.refresh();
        return;
      }
      setError(data?.error || "Batch creation failed. Refresh and try again.");
      setConfirmOpen(false);
      router.refresh();
    } catch {
      setError("Connection was interrupted. Refresh the batch list before retrying; some selected records may already have been processed.");
      setConfirmOpen(false);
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
  const currentValidations = currentStudent?.validations ?? [];

  const previewIndex = previewedStudentId === null ? -1 : selectedIds.indexOf(previewedStudentId);
  const hasPrev = previewIndex > 0;
  const hasNext = previewIndex >= 0 && previewIndex < selectedIds.length - 1;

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

      {/* Batch summary confirmation */}
      {confirmOpen && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Confirm batch print">
          <div className="modal-panel !max-w-3xl p-6">
            <h3 className="mb-2 text-base font-bold text-[var(--ink)]">Confirm Batch Print</h3>
            <p className="text-muted mb-3 text-xs leading-relaxed">
              You are about to create a print batch for <strong>{selected.size}</strong> ID card
              {selected.size === 1 ? "" : "s"} for issue year <strong>{issueSchoolYear}</strong>. This will:
            </p>
            <ul className="mb-3 list-inside list-disc text-xs leading-relaxed" style={{ color: "var(--muted)" }}>
              <li>save the confirmed academic profile and current semester-validation snapshot for each card</li>
              <li>use the active template version without changing the original application data</li>
              <li>keep the existing one-initial-print-per-application restriction</li>
            </ul>
            <p className="mb-2 text-xs font-semibold text-[var(--ink)]">Confirm each current academic profile against official school information:</p>

            {/* ID card preview for the currently inspected student */}
            {selectedRows.length > 0 && (
              <>
                <div className="flex flex-wrap items-center gap-2 mb-3">
                  <button
                    type="button"
                    className="btn btn-outline btn-sm"
                    disabled={!hasPrev}
                    onClick={() => selectStudent(selectedIds[previewIndex - 1])}
                  >
                    <ChevronLeft className="h-4 w-4" aria-hidden /> Previous student
                  </button>
                  <SelectField
                    id="preview_student"
                    className="inp"
                    value={String(previewedStudentId)}
                    onChange={(event) => selectStudent(Number(event.target.value))}
                    aria-label="Select student to preview"
                  >
                    {selectedRows.map((r) => (
                      <option key={r.id} value={String(r.id)}>
                        {r.name} · {r.code}
                      </option>
                    ))}
                  </SelectField>
                  <button
                    type="button"
                    className="btn btn-outline btn-sm"
                    disabled={!hasNext}
                    onClick={() => selectStudent(selectedIds[previewIndex + 1])}
                  >
                    Next student <ChevronRight className="h-4 w-4" aria-hidden />
                  </button>
                  <span className="text-xs text-muted">
                    Previewing student {previewIndex + 1} of {selectedRows.length}
                  </span>
                </div>

                {currentStudent && (
                  <div className="flex items-center gap-2 mb-3">
                    <span className="font-mono font-semibold text-xs">{currentStudent.code}</span>
                    <span className="text-sm font-semibold text-[var(--ink)] truncate max-w-xs">
                      {currentStudent.name}
                    </span>
                  </div>
                )}

                {/* keyed so the preview remounts (and refetches) when the student changes */}
                <StudentPreviewCard
                  key={String(previewedStudentId)}
                  applicationId={currentStudent?.id ?? null}
                  profile={currentProfile}
                  validations={currentValidations}
                  template={template}
                />
              </>
            )}

            {outOfRangeRecords.length > 0 && (
              <p className="mb-3 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-800" role="status">
                Warning: {outOfRangeRecords.length} validation record{outOfRangeRecords.length === 1 ? "" : "s"} fall outside the card rows and will not appear: {outOfRangeRecords.map((record) => `${record.code} ${record.schoolYear} ${record.semester} (${record.status})`).join("; ")}.
              </p>
            )}
            <div className="max-h-64 space-y-2.5 overflow-y-auto rounded-lg border p-3" style={{ borderColor: "var(--line)" }}>
              {selectedRows.map((r) => (
                <div key={r.id} className="grid items-center gap-3 rounded-lg border p-3 sm:grid-cols-[minmax(180px,1fr)_160px_220px]" style={{ borderColor: "var(--line)" }}>
                  <div className="min-w-0 text-xs">
                    <span className="font-mono font-semibold text-[var(--ink)]">{r.code}</span>
                    <p className="text-muted mt-0.5 truncate">{r.name}</p>
                  </div>
                  <div>
                    <label className="lbl" htmlFor={`issue-grade-${r.id}`}>Current grade</label>
                    <SelectField
                      id={`issue-grade-${r.id}`}
                      className="inp"
                      value={(profiles[r.id]?.gradeLevel ?? r.gradeLevel)}
                      onChange={(event) => {
                        const gradeLevel = event.target.value;
                        updateProfile(r.id, {
                          gradeLevel,
                          trackStrand: gradeLevel === "Grade 11" || gradeLevel === "Grade 12"
                            ? profiles[r.id]?.trackStrand ?? r.trackStrand
                            : null,
                        });
                      }}
                    >
                      {GRADE_LEVELS.map((gradeLevel) => <option key={gradeLevel} value={gradeLevel}>{gradeLevel}</option>)}
                    </SelectField>
                  </div>
                  <div>
                    <label className="lbl" htmlFor={`issue-strand-${r.id}`}>Current strand</label>
                    <SelectField
                      id={`issue-strand-${r.id}`}
                      className="inp"
                      value={profiles[r.id]?.trackStrand ?? r.trackStrand ?? ""}
                      disabled={(profiles[r.id]?.gradeLevel ?? r.gradeLevel) !== "Grade 11" && (profiles[r.id]?.gradeLevel ?? r.gradeLevel) !== "Grade 12"}
                      onChange={(event) => updateProfile(r.id, { trackStrand: event.target.value || null })}
                    >
                      <option value="">Select strand</option>
                      {TRACK_STRANDS.map((strand) => <option key={strand} value={strand}>{strand}</option>)}
                    </SelectField>
                  </div>
                </div>
              ))}
            </div>
            <label className="mt-3 flex items-start gap-2 text-xs leading-relaxed">
              <input
                type="checkbox"
                className="mt-0.5 h-4 w-4"
                checked={profilesConfirmed}
                onChange={(event) => setProfilesConfirmed(event.target.checked)}
              />
              <span>I verified each displayed grade and SHS strand against official school enrollment information. These values will be frozen for this card issuance.</span>
            </label>
            <div className="mt-4 flex justify-end gap-2">
              <button type="button" className="btn btn-outline" onClick={() => setConfirmOpen(false)} disabled={busy}>
                Cancel
              </button>
              <button type="button" className="btn btn-gold" onClick={createBatch} disabled={busy || !profilesConfirmed || !profilesValid}>
                {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Printer className="h-4 w-4" aria-hidden />}
                Confirm &amp; Print
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
