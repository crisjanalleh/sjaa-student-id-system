"use client";

import { BadgeCheck, ChevronLeft, ChevronRight, Download, Plus, Search, ShieldCheck, X } from "lucide-react";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import SelectField from "@/components/select-field";
import { readJsonResponse } from "@/lib/client-response";
import { GRADE_LEVELS, TRACK_STRANDS } from "@/lib/fields";

type Term = {
  id: number;
  schoolYear: string;
  semester: "first" | "second";
  status: "draft" | "open" | "closed";
  startsOn: string | null;
  endsOn: string | null;
};

type ValidationRow = {
  id: number;
  applicationCode: string;
  studentIdNumber: string;
  firstName: string;
  middleName: string | null;
  lastName: string;
  suffix: string | null;
  gradeLevel: string;
  trackStrand: string | null;
  applicationStatus: string;
  validationStatus: "validated" | "not_enrolled" | "exempt" | "revoked" | "not_yet_validated";
  validatedAt: string | null;
  validatingAdminName: string | null;
  reason: string | null;
  source: "digital" | "physical_id_stamp" | null;
  physicalValidatedOn: string | null;
  validationId: number | null;
  validationUpdatedAt: string | null;
};

type Listing = {
  rows: ValidationRow[];
  total: number;
  page: number;
  pageSize: number;
  summary: {
    eligible: number;
    validated: number;
    notYetValidated: number;
    notEnrolled: number;
    exempt: number;
    revoked: number;
  };
};

const EMPTY_LISTING: Listing = {
  rows: [],
  total: 0,
  page: 1,
  pageSize: 25,
  summary: { eligible: 0, validated: 0, notYetValidated: 0, notEnrolled: 0, exempt: 0, revoked: 0 },
};

const SEMESTER_LABEL: Record<Term["semester"], string> = {
  first: "First Semester",
  second: "Second Semester",
};

const STATUS_LABEL: Record<ValidationRow["validationStatus"], string> = {
  validated: "Validated",
  not_yet_validated: "Not yet validated",
  not_enrolled: "Not enrolled",
  exempt: "Exempt",
  revoked: "Revoked",
};

function studentName(row: ValidationRow) {
  return [row.firstName, row.middleName, row.lastName, row.suffix].filter(Boolean).join(" ");
}

function dateLabel(value: string | null) {
  if (!value) return "—";
  return new Intl.DateTimeFormat("en-PH", {
    dateStyle: "medium",
    timeZone: "Asia/Manila",
  }).format(new Date(value));
}

export default function ValidationManager({
  terms: initialTerms,
  initialTermId,
  csrfToken,
  defaultSchoolYear,
}: {
  terms: Term[];
  initialTermId: number | null;
  csrfToken: string;
  defaultSchoolYear: string;
}) {
  const [terms, setTerms] = useState(initialTerms);
  const [termId, setTermId] = useState(initialTermId ? String(initialTermId) : "");
  const [listing, setListing] = useState(EMPTY_LISTING);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [page, setPage] = useState(1);
  const [searchText, setSearchText] = useState("");
  const [search, setSearch] = useState("");
  const [grade, setGrade] = useState("");
  const [strand, setStrand] = useState("");
  const [status, setStatus] = useState("");
  const [createYear, setCreateYear] = useState(defaultSchoolYear);
  const [createSemester, setCreateSemester] = useState<Term["semester"]>("first");
  const [createStartsOn, setCreateStartsOn] = useState("");
  const [createEndsOn, setCreateEndsOn] = useState("");
  const [busy, setBusy] = useState(false);
  const [activeRow, setActiveRow] = useState<ValidationRow | null>(null);
  const [action, setAction] = useState("validated");
  const [actionGrade, setActionGrade] = useState("");
  const [actionStrand, setActionStrand] = useState("");
  const [reason, setReason] = useState("");
  const [physicalValidatedOn, setPhysicalValidatedOn] = useState("");
  const [historicalEntry, setHistoricalEntry] = useState(false);
  const [historicalCorrection, setHistoricalCorrection] = useState(false);
  const [physicalStampVerified, setPhysicalStampVerified] = useState(false);

  const selectedTerm = useMemo(
    () => terms.find((term) => String(term.id) === termId) ?? null,
    [terms, termId],
  );
  const historicalAction = historicalEntry || historicalCorrection;

  useEffect(() => {
    if (!termId) return;
    const controller = new AbortController();
    const params = new URLSearchParams({
      termId,
      page: String(page),
      search,
      grade,
      strand,
      status,
    });
    void fetch(`/api/admin/validation?${params}`, {
      cache: "no-store",
      signal: controller.signal,
    })
      .then(async (response) => {
        const data = await readJsonResponse<{ ok?: boolean; error?: string } & Partial<Listing>>(
          response,
          "The validation register returned an empty or invalid response",
        );
        if (!response.ok || !data.ok) throw new Error(data.error || `Could not load the validation register (HTTP ${response.status}).`);
        setError("");
        setListing({
          rows: data.rows ?? [],
          total: data.total ?? 0,
          page: data.page ?? 1,
          pageSize: data.pageSize ?? 25,
          summary: data.summary ?? EMPTY_LISTING.summary,
        });
      })
      .catch((err: unknown) => {
        if (err instanceof DOMException && err.name === "AbortError") return;
        setError(err instanceof Error ? err.message : "Could not load the validation register.");
      });
    return () => controller.abort();
  }, [termId, page, search, grade, strand, status, refresh]);

  function updateTerm(updated: Term) {
    setTerms((current) => current.map((term) => term.id === updated.id ? updated : term));
  }

  async function createTerm(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch("/api/admin/academic-terms", {
        method: "POST",
        headers: { "content-type": "application/json", "x-csrf-token": csrfToken },
        body: JSON.stringify({
          schoolYear: createYear,
          semester: createSemester,
          startsOn: createStartsOn || null,
          endsOn: createEndsOn || null,
        }),
      });
      const data = await readJsonResponse<{ ok?: boolean; id?: number; error?: string }>(
        response,
        "The server returned an empty or invalid response while creating the term",
      );
      if (!response.ok || !data.ok || !data.id) throw new Error(data.error || `Could not create the term (HTTP ${response.status}).`);
      const term: Term = {
        id: data.id,
        schoolYear: createYear,
        semester: createSemester,
        status: "draft",
        startsOn: createStartsOn || null,
        endsOn: createEndsOn || null,
      };
      setTerms((current) => [term, ...current]);
      setTermId(String(term.id));
      setPage(1);
      setNotice("Draft academic term created. Open it when official validation may begin.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create the term.");
    } finally {
      setBusy(false);
    }
  }

  async function setTermStatus(nextStatus: "open" | "closed") {
    if (!selectedTerm || busy) return;
    const prompt = nextStatus === "open"
      ? `Open ${SEMESTER_LABEL[selectedTerm.semester]} ${selectedTerm.schoolYear}? This enables validation updates.`
      : `Close ${SEMESTER_LABEL[selectedTerm.semester]} ${selectedTerm.schoolYear}? This makes the term read-only.`;
    if (!window.confirm(prompt)) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch(`/api/admin/academic-terms/${selectedTerm.id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json", "x-csrf-token": csrfToken },
        body: JSON.stringify({ status: nextStatus }),
      });
      const data = await readJsonResponse<{ ok?: boolean; error?: string }>(
        response,
        "The server returned an empty or invalid response while updating the term",
      );
      if (!response.ok || !data.ok) throw new Error(data.error || `Could not update the term (HTTP ${response.status}).`);
      updateTerm({ ...selectedTerm, status: nextStatus });
      setNotice(`Term ${nextStatus}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update the term.");
    } finally {
      setBusy(false);
    }
  }

  function openAction(row: ValidationRow, historicalMode: "entry" | "correction" | null = null) {
    setActiveRow(row);
    setAction(row.validationStatus === "validated" ? "correct" : "validated");
    setActionGrade(row.gradeLevel);
    setActionStrand(row.trackStrand ?? "");
    setReason("");
    setPhysicalValidatedOn("");
    setHistoricalEntry(historicalMode === "entry");
    setHistoricalCorrection(historicalMode === "correction");
    setPhysicalStampVerified(false);
    setError("");
  }

  async function saveAction(event: FormEvent) {
    event.preventDefault();
    if (!activeRow || !selectedTerm || busy) return;
    const approved = historicalAction || action === "validated";
    if (historicalAction && !physicalStampVerified) {
      setError("Confirm that the physical ID stamp or sticker was verified.");
      return;
    }
    if (!window.confirm(
      historicalCorrection
        ? `Correct the existing ${STATUS_LABEL[activeRow.validationStatus]} record for ${studentName(activeRow)} as validated from a verified physical ID stamp/sticker? The previous record will remain in the audit history.`
        : historicalEntry
          ? `Record a historical validation for ${studentName(activeRow)} for ${SEMESTER_LABEL[selectedTerm.semester]} ${selectedTerm.schoolYear}, based on a physical ID stamp/sticker?`
        : `${action === "correct" ? "Correct" : "Record"} ${studentName(activeRow)} for ${SEMESTER_LABEL[selectedTerm.semester]} ${selectedTerm.schoolYear} as ${action === "correct" ? "a corrected term snapshot" : action.replace("_", " ")}?`,
    )) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch("/api/admin/validation", {
        method: "POST",
        headers: { "content-type": "application/json", "x-csrf-token": csrfToken },
        body: JSON.stringify({
          termId: selectedTerm.id,
          applicationId: activeRow.id,
          action: historicalCorrection ? "historical_correction" : historicalEntry ? "historical_validated" : action,
          gradeLevel: actionGrade,
          trackStrand: actionStrand,
          reason: reason.trim(),
          physicalValidatedOn: physicalValidatedOn || null,
          physicalStampVerified,
          expectedUpdatedAt: historicalCorrection ? activeRow.validationUpdatedAt : undefined,
        }),
      });
      const data = await readJsonResponse<{ ok?: boolean; error?: string }>(
        response,
        "The server returned an empty or invalid response while saving validation",
      );
      if (!response.ok || !data.ok) throw new Error(data.error || `Could not save validation (HTTP ${response.status}). Refresh before retrying.`);
      setActiveRow(null);
      setNotice(historicalCorrection
        ? "Historical validation corrected; the previous state was preserved in the audit history."
        : approved ? "Student marked validated." : "Validation register updated.");
      setRefresh((value) => value + 1);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save validation.");
    } finally {
      setBusy(false);
    }
  }

  const statusFilterOptions = [
    ["", "All statuses"],
    ["not_yet_validated", "Not yet validated"],
    ["validated", "Validated"],
    ["not_enrolled", "Not enrolled"],
    ["exempt", "Exempt"],
    ["revoked", "Revoked"],
  ];

  return (
    <div className="mx-auto max-w-7xl space-y-5 pb-12">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-muted text-xs font-bold uppercase tracking-wider">Student records</p>
          <h1 className="mt-1 flex items-center gap-2 text-2xl font-extrabold tracking-tight text-[var(--ink)]">
            <ShieldCheck className="h-6 w-6 text-[var(--academic-blue)]" aria-hidden />
            Semester Validation
          </h1>
          <p className="text-muted mt-1 max-w-2xl text-sm">
            Record official enrollment checks independently from ID issuance. No student is validated automatically.
          </p>
        </div>
        {selectedTerm && (
          <a className="btn btn-outline btn-sm" href={`/api/admin/validation/export?termId=${selectedTerm.id}`}>
            <Download className="h-4 w-4" aria-hidden /> Export CSV
          </a>
        )}
      </header>

      {error && <p className="rounded-lg border px-3 py-2 text-sm" style={{ borderColor: "var(--danger)", color: "var(--danger)" }} role="alert">{error}</p>}
      {notice && <p className="rounded-lg border px-3 py-2 text-sm" style={{ borderColor: "var(--success)", color: "var(--success)" }} role="status">{notice}</p>}

      <section className="card grid gap-4 p-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div>
          <label className="lbl" htmlFor="validation_term">Academic term</label>
          <SelectField id="validation_term" className="inp" value={termId} onChange={(event) => { setTermId(event.target.value); setPage(1); }}>
            {!terms.length && <option value="">No terms created</option>}
            {terms.map((term) => (
              <option key={term.id} value={term.id}>
                {term.schoolYear} · {SEMESTER_LABEL[term.semester]} · {term.status}
              </option>
            ))}
          </SelectField>
          {selectedTerm && (
            <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
              <span className={`badge ${selectedTerm.status === "open" ? "badge-approved" : selectedTerm.status === "closed" ? "badge-neutral" : "badge-pending"}`}>
                {selectedTerm.status}
              </span>
              <span className="font-semibold">{selectedTerm.schoolYear} · {SEMESTER_LABEL[selectedTerm.semester]}</span>
              {selectedTerm.startsOn && <span className="text-muted">Starts {selectedTerm.startsOn}</span>}
              {selectedTerm.endsOn && <span className="text-muted">Ends {selectedTerm.endsOn}</span>}
            </div>
          )}
          {selectedTerm?.status === "draft" && (
            <button type="button" className="btn btn-primary btn-sm mt-3" onClick={() => void setTermStatus("open")} disabled={busy}>
              Open term for validation
            </button>
          )}
          {selectedTerm?.status === "open" && (
            <button type="button" className="btn btn-outline btn-sm mt-3" onClick={() => void setTermStatus("closed")} disabled={busy}>
              Close term
            </button>
          )}
          {selectedTerm?.status === "closed" && (
            <p className="text-muted mt-3 text-xs">Closed terms cannot receive ordinary changes. Use Historical Validation Entry only when verifying a physical ID stamp/sticker.</p>
          )}
        </div>

        <form className="grid gap-3 sm:grid-cols-2" onSubmit={createTerm}>
          <h2 className="text-sm font-bold sm:col-span-2">Create a term</h2>
          <div>
            <label className="lbl" htmlFor="term_year">School year</label>
            <input id="term_year" className="inp" value={createYear} onChange={(event) => setCreateYear(event.target.value)} placeholder="2026-2027" required />
          </div>
          <div>
            <label className="lbl" htmlFor="term_semester">Semester</label>
            <SelectField id="term_semester" className="inp" value={createSemester} onChange={(event) => setCreateSemester(event.target.value as Term["semester"])}>
              <option value="first">First Semester</option>
              <option value="second">Second Semester</option>
            </SelectField>
          </div>
          <div>
            <label className="lbl" htmlFor="term_start">Start date (optional)</label>
            <input id="term_start" className="inp" type="date" value={createStartsOn} onChange={(event) => setCreateStartsOn(event.target.value)} />
          </div>
          <div>
            <label className="lbl" htmlFor="term_end">End date (optional)</label>
            <input id="term_end" className="inp" type="date" value={createEndsOn} onChange={(event) => setCreateEndsOn(event.target.value)} />
          </div>
          <button type="submit" className="btn btn-outline btn-sm sm:col-span-2 sm:justify-self-start" disabled={busy}>
            <Plus className="h-4 w-4" aria-hidden /> Create draft term
          </button>
        </form>
      </section>

      {selectedTerm ? (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
            {[
              ["Eligible", listing.summary.eligible],
              ["Validated", listing.summary.validated],
              ["Not yet validated", listing.summary.notYetValidated],
              ["Not enrolled", listing.summary.notEnrolled],
              ["Exempt", listing.summary.exempt],
              ["Revoked", listing.summary.revoked],
            ].map(([label, value]) => (
              <div key={label} className="card p-3">
                <p className="text-muted text-[10px] font-bold uppercase tracking-wide">{label}</p>
                <p className="mt-1 text-xl font-extrabold">{value}</p>
              </div>
            ))}
          </div>

          <section className="card overflow-hidden">
            <div className="grid gap-3 border-b p-4 md:grid-cols-2 xl:grid-cols-[minmax(220px,1fr)_160px_160px_180px_auto]" style={{ borderColor: "var(--line)" }}>
              <form className="relative min-w-0" onSubmit={(event) => { event.preventDefault(); setSearch(searchText.trim()); setPage(1); }}>
                <Search className="field-icon left-3 top-1/2 h-4 w-4 -translate-y-1/2" aria-hidden />
                <input className="inp inp-icon inp-with-action" value={searchText} onChange={(event) => setSearchText(event.target.value)} placeholder="Search name, LRN, control no." aria-label="Search students" />
                {searchText && (
                  <button
                    type="button"
                    className="text-muted absolute right-1.5 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-full transition-colors hover:bg-[var(--line)] hover:text-[var(--ink)]"
                    aria-label="Clear student search"
                    onClick={() => { setSearchText(""); setSearch(""); setPage(1); }}
                  >
                    <X className="h-4 w-4" aria-hidden />
                  </button>
                )}
              </form>
              <SelectField className="inp" aria-label="Filter by grade" value={grade} onChange={(event) => { setGrade(event.target.value); setPage(1); }}>
                <option value="">All grades</option>
                {GRADE_LEVELS.map((item) => <option key={item} value={item}>{item}</option>)}
              </SelectField>
              <SelectField className="inp" aria-label="Filter by strand" value={strand} onChange={(event) => { setStrand(event.target.value); setPage(1); }}>
                <option value="">All strands</option>
                {TRACK_STRANDS.map((item) => <option key={item} value={item}>{item}</option>)}
              </SelectField>
              <SelectField className="inp" aria-label="Filter by validation status" value={status} onChange={(event) => { setStatus(event.target.value); setPage(1); }}>
                {statusFilterOptions.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </SelectField>
              {(search || searchText || grade || strand || status) && (
                <button type="button" className="btn btn-ghost btn-sm justify-self-start" onClick={() => { setSearchText(""); setSearch(""); setGrade(""); setStrand(""); setStatus(""); setPage(1); }}>
                  <X className="h-4 w-4" aria-hidden /> Clear filters
                </button>
              )}
            </div>
            {selectedTerm.status !== "open" && (
              <p className="border-b px-4 py-2 text-xs text-muted" style={{ borderColor: "var(--line)" }}>
                {selectedTerm.status === "closed" ? "This term is read-only." : "Open the draft term before recording validations."}
              </p>
            )}
            {listing.rows.length === 0 ? (
              <p className="text-muted px-4 py-10 text-center text-sm">
                {listing.summary.eligible === 0 ? "No active approved, printed, or claimed students are eligible yet." : "No students match these filters."}
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[1050px] text-left text-xs">
                  <thead className="text-muted bg-[var(--bg)] text-[10px] uppercase tracking-wide">
                    <tr>
                      <th className="px-4 py-3">Student</th>
                      <th className="px-3 py-3">Grade / strand</th>
                      <th className="px-3 py-3">ID status</th>
                      <th className="px-3 py-3">Validation</th>
                      <th className="px-3 py-3">Validated date / by</th>
                      <th className="px-4 py-3 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y" style={{ borderColor: "var(--line)" }}>
                    {listing.rows.map((row) => (
                      <tr key={row.id}>
                        <td className="px-4 py-3">
                          <p className="font-bold">{studentName(row)}</p>
                          <p className="text-muted mt-0.5 font-mono">{row.studentIdNumber} · {row.applicationCode}</p>
                        </td>
                        <td className="px-3 py-3">{row.gradeLevel}{row.trackStrand ? ` · ${row.trackStrand}` : ""}</td>
                        <td className="px-3 py-3 capitalize">{row.applicationStatus}</td>
                        <td className="px-3 py-3">
                          <span className={`badge ${row.validationStatus === "validated" ? "badge-approved" : row.validationStatus === "not_yet_validated" ? "badge-pending" : "badge-neutral"}`}>
                            {STATUS_LABEL[row.validationStatus]}
                          </span>
                          {row.reason && <p className="text-muted mt-1 max-w-48 truncate" title={row.reason}>{row.reason}</p>}
                          {row.source === "physical_id_stamp" && (
                            <p className="mt-1 text-[10px] font-semibold text-[var(--academic-blue)]">
                              Historical physical ID stamp/sticker{row.physicalValidatedOn ? ` · original date ${row.physicalValidatedOn}` : " · original date unknown"}
                            </p>
                          )}
                        </td>
                        <td className="px-3 py-3">
                          {row.validationStatus === "validated" ? (
                            <>
                              <p>{dateLabel(row.validatedAt)}</p>
                              <p className="text-muted mt-0.5">{row.validatingAdminName || "Administrator"}</p>
                            </>
                          ) : "—"}
                        </td>
                        <td className="px-4 py-3 text-right">
                          <div className="flex flex-wrap justify-end gap-1.5">
                            <button type="button" className="btn btn-outline btn-sm" disabled={selectedTerm.status !== "open"} onClick={() => openAction(row)}>
                              <BadgeCheck className="h-4 w-4" aria-hidden /> Update
                            </button>
                            <button
                              type="button"
                              className="btn btn-ghost btn-sm"
                              disabled={row.validationStatus !== "not_yet_validated"}
                              onClick={() => openAction(row, "entry")}
                              title={row.validationStatus !== "not_yet_validated" ? "A record already exists; use the historical correction action if this term is closed." : undefined}
                            >
                              Historical Validation Entry
                            </button>
                            {selectedTerm.status === "closed" &&
                              ["not_enrolled", "exempt", "revoked"].includes(row.validationStatus) && (
                                <button
                                  type="button"
                                  className="btn btn-outline btn-sm"
                                  onClick={() => openAction(row, "correction")}
                                >
                                  Correct as Historical
                                </button>
                              )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <div className="flex items-center justify-between border-t px-4 py-3 text-xs" style={{ borderColor: "var(--line)" }}>
              <span className="text-muted">{listing.total ? `Showing ${(page - 1) * listing.pageSize + 1}–${Math.min(page * listing.pageSize, listing.total)} of ${listing.total}` : "No results"}</span>
              <div className="flex gap-2">
                <button type="button" className="btn btn-outline btn-sm" disabled={page <= 1} onClick={() => setPage((value) => value - 1)} aria-label="Previous page"><ChevronLeft className="h-4 w-4" aria-hidden /></button>
                <button type="button" className="btn btn-outline btn-sm" disabled={page * listing.pageSize >= listing.total} onClick={() => setPage((value) => value + 1)} aria-label="Next page"><ChevronRight className="h-4 w-4" aria-hidden /></button>
              </div>
            </div>
          </section>
          <p className="text-muted text-xs leading-relaxed">
            Digital records do not update a physical card already printed. Use the school-approved stamp/signature process or an authorized reissue.
          </p>
        </>
      ) : (
        <section className="card px-4 py-10 text-center">
          <p className="font-bold">Create an academic term to begin</p>
          <p className="text-muted mt-1 text-sm">New terms start as Draft and never validate students automatically.</p>
        </section>
      )}

      {activeRow && selectedTerm && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="validation-action-title">
          <form className="modal-panel space-y-4 p-5" onSubmit={saveAction}>
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 id="validation-action-title" className="text-base font-bold">
                  {historicalCorrection
                    ? "Correct closed-term historical record"
                    : historicalEntry ? "Historical Validation Entry" : "Update semester record"}
                </h2>
                <p className="text-muted mt-1 text-xs">{studentName(activeRow)} · {activeRow.studentIdNumber}</p>
                <p className="mt-1 text-xs font-semibold">{selectedTerm.schoolYear} · {SEMESTER_LABEL[selectedTerm.semester]}</p>
              </div>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setActiveRow(null)} aria-label="Close"><X className="h-4 w-4" aria-hidden /></button>
            </div>
            {historicalEntry && (
              <p className="rounded-md border px-3 py-2 text-xs leading-relaxed" style={{ borderColor: "var(--line)" }}>
                Historical record — verified against a physical ID stamp/sticker. This creates a new digital record and does not change other semesters.
              </p>
            )}
            {historicalCorrection && (
              <div className="space-y-2 rounded-md border px-3 py-2 text-xs leading-relaxed" style={{ borderColor: "var(--line)" }}>
                <p className="font-semibold">This closed-term record already exists and will not be overwritten silently.</p>
                <p>Previous: {STATUS_LABEL[activeRow.validationStatus]} · {activeRow.gradeLevel}{activeRow.trackStrand ? ` · ${activeRow.trackStrand}` : ""} · {activeRow.source === "physical_id_stamp" ? "physical ID stamp/sticker" : "digital"} · original date {activeRow.physicalValidatedOn || "unknown"} · changed {dateLabel(activeRow.validationUpdatedAt)} · {activeRow.reason || "no reason recorded"}</p>
                <p>The correction reason and full previous state will be retained in the audit history. The term will remain closed.</p>
              </div>
            )}
            {!historicalAction && <div>
              <label className="lbl" htmlFor="validation_action">Action</label>
              <SelectField id="validation_action" className="inp" value={action} onChange={(event) => setAction(event.target.value)}>
                {activeRow.validationStatus !== "validated" && <option value="validated">Validated (official enrollment confirmed)</option>}
                <option value="not_enrolled">Not enrolled</option>
                <option value="exempt">Exempt</option>
                {activeRow.validationStatus === "validated" && <option value="revoked">Revoke validation</option>}
                {activeRow.validationStatus !== "not_yet_validated" && <option value="correct">Correct grade/strand snapshot</option>}
              </SelectField>
            </div>}
            {(historicalEntry || historicalCorrection) && (
              <div>
                <label className="lbl" htmlFor="physical_validation_date">Original physical validation date (optional)</label>
                <input
                  id="physical_validation_date"
                  className="inp"
                  type="date"
                  value={physicalValidatedOn}
                  onChange={(event) => setPhysicalValidatedOn(event.target.value)}
                />
                <p className="text-muted mt-1 text-xs">Leave blank if the original date is unknown. The audit record will keep today&apos;s actual correction time.</p>
              </div>
            )}
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="lbl" htmlFor="validation_grade">Grade for this term</label>
                <SelectField id="validation_grade" className="inp" value={actionGrade} onChange={(event) => { setActionGrade(event.target.value); if (event.target.value !== "Grade 11" && event.target.value !== "Grade 12") setActionStrand(""); }}>
                  {GRADE_LEVELS.map((item) => <option key={item} value={item}>{item}</option>)}
                </SelectField>
              </div>
              <div>
                <label className="lbl" htmlFor="validation_strand">Track / strand</label>
                <SelectField id="validation_strand" className="inp" value={actionStrand} onChange={(event) => setActionStrand(event.target.value)} disabled={actionGrade !== "Grade 11" && actionGrade !== "Grade 12"}>
                  <option value="">Select…</option>
                  {TRACK_STRANDS.map((item) => <option key={item} value={item}>{item}</option>)}
                </SelectField>
              </div>
            </div>
            {(historicalEntry || historicalCorrection || action !== "validated") && (
              <div>
                <label className="lbl" htmlFor="validation_reason">{historicalEntry ? "Verification note (required)" : "Reason (required)"}</label>
                <textarea id="validation_reason" className="inp" rows={3} minLength={8} maxLength={500} required value={reason} onChange={(event) => setReason(event.target.value)} placeholder={historicalEntry || historicalCorrection ? "Describe how the physical ID stamp/sticker was verified and why this record needs correction." : "Record the official basis for this change."} />
              </div>
            )}
            {historicalAction && (
              <div className="space-y-2 rounded-md border px-3 py-2 text-xs leading-relaxed" style={{ borderColor: "var(--line)" }}>
                <p className="font-semibold">Proposed: Validated · {actionGrade}{actionStrand ? ` · ${actionStrand}` : ""} · physical ID stamp/sticker · {physicalValidatedOn || "original date unknown"} · {reason.trim() || "verification note required"}</p>
                <label className="flex items-start gap-2">
                  <input
                    type="checkbox"
                    className="mt-0.5 h-4 w-4"
                    checked={physicalStampVerified}
                    onChange={(event) => setPhysicalStampVerified(event.target.checked)}
                  />
                  <span>I personally verified the physical ID stamp/sticker for this student and term.</span>
                </label>
              </div>
            )}
            <p className="rounded-md border px-3 py-2 text-xs leading-relaxed" style={{ borderColor: "var(--line)" }}>
              {historicalCorrection
                ? "This dedicated correction is the only closed-term exception. It changes no other semester and never reopens the term."
                : historicalEntry
                ? "Confirm that a human administrator verified this physical ID stamp/sticker. No other semester is inferred or changed."
                : "Confirm that the school's official enrollment record was checked. This action does not change the student's ID application status."}
            </p>
            <div className="flex justify-end gap-2">
              <button type="button" className="btn btn-outline" onClick={() => setActiveRow(null)} disabled={busy}>Cancel</button>
              <button type="submit" className="btn btn-primary" disabled={busy || (historicalAction && !physicalStampVerified) || ((historicalAction || action !== "validated") && reason.trim().length < 8)}>
                {busy ? "Saving…" : historicalCorrection ? "Confirm historical correction" : historicalEntry ? "Confirm historical entry" : "Confirm update"}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
