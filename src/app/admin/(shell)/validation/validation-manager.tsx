"use client";

import {
  BadgeCheck,
  Ban,
  Calendar,
  CalendarDays,
  CalendarPlus,
  CalendarRange,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Download,
  Filter,
  GraduationCap,
  Layers,
  ListChecks,
  Lock,
  Play,
  Search,
  ShieldCheck,
  UserX,
  Users,
  X,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import SelectField from "@/components/select-field";
import DateTimePicker from "@/components/date-time-picker";
import SortIcon from "@/components/sort-icon";
import { Modal } from "@/components/modal";
import { readJsonResponse } from "@/lib/client-response";
import { GRADE_LEVELS, TRACK_STRANDS } from "@/lib/fields";
import { normalizeSchoolYear } from "@/lib/school-year";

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

type BulkTarget = {
  id: number;
  applicationCode: string;
  studentIdNumber: string;
  firstName: string;
  middleName: string | null;
  lastName: string;
  suffix: string | null;
  gradeLevel: string;
  trackStrand: string | null;
  kind: "new" | "outdated";
  validationStatus: string;
  validationUpdatedAt: string | null;
};

const EMPTY_LISTING: Listing = {
  rows: [],
  total: 0,
  page: 1,
  pageSize: 15,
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

function studentName(row: { firstName: string; middleName: string | null; lastName: string; suffix: string | null }) {
  const mi = row.middleName ? `${row.middleName.charAt(0)}.` : "";
  const first = `${row.firstName}${mi}`.trim();
  const sfx = row.suffix ? ` ${row.suffix}` : "";
  return `${row.lastName}, ${first}${sfx}`.replace(/\s+/g, " ").trim();
}

function dateLabel(value: string | null) {
  if (!value) return "—";
  return new Intl.DateTimeFormat("en-PH", {
    dateStyle: "medium",
    timeZone: "Asia/Manila",
  }).format(new Date(value));
}

function statusWord(status: Term["status"]) {
  return status === "open" ? "Active" : status === "closed" ? "Closed" : "Draft";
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
  const [termStatusPending, setTermStatusPending] = useState<"open" | "closed" | null>(null);
  const [activeRow, setActiveRow] = useState<ValidationRow | null>(null);
  const [action, setAction] = useState("validated");
  const [actionGrade, setActionGrade] = useState("");
  const [actionStrand, setActionStrand] = useState("");
  const [reason, setReason] = useState("");
  const [physicalValidatedOn, setPhysicalValidatedOn] = useState("");
  const [historicalEntry, setHistoricalEntry] = useState(false);
  const [historicalCorrection, setHistoricalCorrection] = useState(false);
  const [physicalStampVerified, setPhysicalStampVerified] = useState(false);
  const [sort, setSort] = useState<{ key: "student" | "grade" | "appStatus" | "validation" | "validated"; dir: "asc" | "desc" }>({ key: "student", dir: "asc" });
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkTargets, setBulkTargets] = useState<BulkTarget[]>([]);
  const [bulkPage, setBulkPage] = useState(1);
  const [bulkLoading, setBulkLoading] = useState(false);
  const [bulkApplying, setBulkApplying] = useState(false);

  const selectedTerm = useMemo(
    () => terms.find((term) => String(term.id) === termId) ?? null,
    [terms, termId],
  );

  // A term may only exist once per school year + semester. Flag the entered
  // combination up front so the admin is stopped before submitting a duplicate.
  const createDuplicate = useMemo(() => {
    const year = normalizeSchoolYear(createYear);
    if (!year) return null;
    return terms.find((term) => term.schoolYear === year && term.semester === createSemester) ?? null;
  }, [createYear, createSemester, terms]);

  // Opening a draft must not produce a second active term for the same
  // school year + semester.
  const openDuplicate = useMemo(() => {
    if (!selectedTerm) return null;
    return (
      terms.find(
        (term) =>
          term.id !== selectedTerm.id &&
          term.schoolYear === selectedTerm.schoolYear &&
          term.semester === selectedTerm.semester &&
          term.status === "open",
      ) ?? null
    );
  }, [selectedTerm, terms]);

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
          pageSize: data.pageSize ?? 15,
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
    if (createDuplicate) {
      setError(
        `A ${SEMESTER_LABEL[createDuplicate.semester]} ${createDuplicate.schoolYear} term already exists (${statusWord(createDuplicate.status)}). Each school year and semester can have only one term.`,
      );
      return;
    }
    if (!createStartsOn || !createEndsOn) {
      setError("Start date and end date are required.");
      return;
    }
    if (createStartsOn > createEndsOn) {
      setError("End date must be on or after the start date.");
      return;
    }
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

  async function applyTermStatus(nextStatus: "open" | "closed") {
    if (!selectedTerm || busy) return;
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
      setNotice(
        nextStatus === "open"
          ? "Term opened. Validation updates are now enabled."
          : "Term closed. The term is now read-only.",
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update the term.");
    } finally {
      setBusy(false);
      setTermStatusPending(null);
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
          expectedUpdatedAt: activeRow.validationUpdatedAt,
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

  async function openBulk() {
    if (!selectedTerm || busy || bulkLoading) return;
    setBulkLoading(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch(`/api/admin/validation/bulk?termId=${selectedTerm.id}`, { cache: "no-store" });
      const data = await readJsonResponse<{ ok?: boolean; error?: string; targets?: BulkTarget[] }>(
        response,
        "The server returned an empty or invalid response while loading records to update",
      );
      if (!response.ok || !data.ok) throw new Error(data.error || `Could not load records to update (HTTP ${response.status}).`);
      const targets = data.targets ?? [];
      if (targets.length === 0) {
        setNotice("All eligible records are already up to date for this term. Nothing to bulk-update.");
        return;
      }
      setBulkTargets(targets);
      setBulkPage(1);
      setBulkOpen(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load records to update.");
    } finally {
      setBulkLoading(false);
    }
  }

  async function applyBulk() {
    if (!selectedTerm || bulkApplying) return;
    setBulkApplying(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch("/api/admin/validation/bulk", {
        method: "POST",
        headers: { "content-type": "application/json", "x-csrf-token": csrfToken },
        body: JSON.stringify({ termId: selectedTerm.id }),
      });
      const data = await readJsonResponse<{ ok?: boolean; error?: string; created?: number; refreshed?: number; failed?: number; messages?: string[] }>(
        response,
        "The server returned an empty or invalid response while applying the bulk update",
      );
      if (!response.ok || !data.ok) throw new Error(data.error || `Could not complete the bulk update (HTTP ${response.status}).`);
      const created = data.created ?? 0;
      const refreshed = data.refreshed ?? 0;
      const failed = data.failed ?? 0;
      setBulkOpen(false);
      setBulkTargets([]);
      setRefresh((value) => value + 1);
      setNotice(
        failed > 0
          ? `Bulk update finished: ${created} newly validated, ${refreshed} refreshed. ${failed} could not be updated — ${data.messages?.[0] ?? "refresh the register and retry"}.`
          : `Bulk update complete: ${created} newly validated, ${refreshed} outdated refreshed.`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not complete the bulk update.");
    } finally {
      setBulkApplying(false);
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

  const validationProgress = listing.summary.eligible > 0
    ? Math.round((listing.summary.validated / listing.summary.eligible) * 100)
    : 0;

  const summaryItems = [
    { key: "", label: "Eligible", value: listing.summary.eligible, icon: Users, accent: "var(--academic-blue)" },
    { key: "validated", label: "Validated", value: listing.summary.validated, icon: CheckCircle2, accent: "var(--st-claimed)" },
    { key: "not_yet_validated", label: "Not yet validated", value: listing.summary.notYetValidated, icon: Clock, accent: "var(--st-pending)" },
    { key: "not_enrolled", label: "Not enrolled", value: listing.summary.notEnrolled, icon: UserX, accent: "var(--muted)" },
    { key: "exempt", label: "Exempt", value: listing.summary.exempt, icon: ShieldCheck, accent: "var(--academic-blue)" },
    { key: "revoked", label: "Revoked", value: listing.summary.revoked, icon: Ban, accent: "var(--danger)" },
  ] as const;

  const hasFilters = Boolean(search || searchText || grade || strand || status);

  const sortedRows = useMemo(() => {
    const dir = sort.dir === "asc" ? 1 : -1;
    const val = (r: ValidationRow): string => {
      switch (sort.key) {
        case "student": return studentName(r).toLowerCase();
        case "grade": return `${r.gradeLevel} ${r.trackStrand ?? ""}`.toLowerCase();
        case "appStatus": return r.applicationStatus.toLowerCase();
        case "validation": return r.validationStatus;
        case "validated": return r.validatedAt ?? "";
      }
      return "";
    };
    return [...listing.rows].sort((a, b) => {
      const va = val(a), vb = val(b);
      if (va < vb) return -1 * dir;
      if (va > vb) return 1 * dir;
      return a.id - b.id;
    });
  }, [listing.rows, sort]);

  function toggleSort(key: (typeof sort)["key"]) {
    setSort((current) => ({ key, dir: current.key === key && current.dir === "asc" ? "desc" : "asc" }));
  }
  const sortTh = (key: (typeof sort)["key"], label: string, right = false) => (
    <th className={right ? "!text-right" : undefined} aria-sort={sort.key === key ? (sort.dir === "asc" ? "ascending" : "descending") : "none"}>
      <button
        type="button"
        onClick={() => toggleSort(key)}
        className={`inline-flex items-center gap-1.5 no-underline font-bold transition-colors ${right ? "flex-row-reverse" : ""}`}
      >
        {label}
        <SortIcon active={sort.key === key} dir={sort.dir} />
      </button>
    </th>
  );

  const termLabel = selectedTerm ? `${SEMESTER_LABEL[selectedTerm.semester]} ${selectedTerm.schoolYear}` : "this term";
  const termDates =
    selectedTerm?.startsOn && selectedTerm?.endsOn
      ? `${dateLabel(selectedTerm.startsOn)} → ${dateLabel(selectedTerm.endsOn)}`
      : null;

  const BULK_PAGE_SIZE = 15;
  const bulkFresh = bulkTargets.filter((target) => target.kind === "new").length;
  const bulkOutdated = bulkTargets.length - bulkFresh;
  const bulkPageCount = Math.max(1, Math.ceil(bulkTargets.length / BULK_PAGE_SIZE));
  const bulkPageSafe = Math.min(bulkPage, bulkPageCount);
  const bulkPageTargets = bulkTargets.slice((bulkPageSafe - 1) * BULK_PAGE_SIZE, bulkPageSafe * BULK_PAGE_SIZE);

  return (
    <div className="mx-auto max-w-7xl space-y-6 pb-12">
      {/* Breadcrumb & Page Head */}
      <div className="space-y-2">
        <nav className="flex items-center gap-1.5 text-xs text-muted font-medium" aria-label="Breadcrumb">
          <Link href="/admin" className="hover:text-[var(--ink)] transition-colors">
            Dashboard
          </Link>
          <ChevronRight className="h-3.5 w-3.5 opacity-60" aria-hidden />
          <span className="text-[var(--ink)] font-semibold">Semester Validation</span>
        </nav>

        <div className="flex flex-wrap items-center justify-between gap-4 pt-1">
          <div>
            <h1 className="flex items-center gap-2.5 text-2xl font-extrabold tracking-tight text-[var(--ink)]">
              <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[var(--academic-blue)]/12 text-[var(--academic-blue)] ring-1 ring-[var(--academic-blue)]/20 shadow-xs">
                <ShieldCheck className="h-5 w-5" aria-hidden />
              </span>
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
        </div>
      </div>

      {error && (
        <p className="rounded-xl border px-4 py-3 text-sm font-medium" style={{ borderColor: "var(--danger)", background: "color-mix(in srgb, var(--danger) 8%, var(--card))", color: "var(--danger)" }} role="alert">
          {error}
        </p>
      )}
      {notice && (
        <p className="rounded-xl border px-4 py-3 text-sm font-medium" style={{ borderColor: "var(--success)", background: "color-mix(in srgb, var(--success) 8%, var(--card))", color: "var(--success)" }} role="status">
          {notice}
        </p>
      )}

      {/* Term Overview Card — placed at top before other cards */}
      {selectedTerm && (
        <section className="card overflow-hidden border border-[var(--line)] bg-[var(--elevated)] shadow-sm" aria-label="Validation summary">
          {/* Header: term identity + completion percent */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--line)] bg-[var(--card)]/60 px-5 py-3.5">
            <div className="flex items-center gap-3">
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[var(--academic-blue)]/12 text-[var(--academic-blue)]">
                <BadgeCheck className="h-4 w-4" aria-hidden />
              </span>
              <div>
                <p className="text-sm font-bold text-[var(--ink)] leading-tight">
                  {selectedTerm.schoolYear} · {SEMESTER_LABEL[selectedTerm.semester]}
                </p>
                <p className="text-muted text-[11px] mt-0.5 leading-tight">
                  {selectedTerm.startsOn && selectedTerm.endsOn
                    ? `${selectedTerm.startsOn} → ${selectedTerm.endsOn}`
                    : selectedTerm.startsOn
                    ? `Starts ${selectedTerm.startsOn}`
                    : "No term dates set"}
                </p>
              </div>
              <span className={`badge ${selectedTerm.status === "open" ? "badge-claimed" : selectedTerm.status === "closed" ? "badge-neutral" : "badge-pending"}`}>
                {selectedTerm.status === "open" ? "Active" : selectedTerm.status === "closed" ? "Closed" : "Draft"}
              </span>
            </div>
            <div className="text-right text-xs">
              <p className="text-base font-extrabold text-[var(--ink)] tabular-nums leading-tight">{validationProgress}%</p>
              <p className="text-muted text-[11px] font-medium">completion</p>
            </div>
          </div>

          {/* Stats grid: 6 clickable filter tiles */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 divide-y divide-[var(--line)] lg:divide-x lg:divide-y-0">
            {summaryItems.map((item) => {
              const Icon = item.icon;
              const active = status === item.key && item.key !== "";
              const pct = listing.summary.eligible > 0 && item.key !== ""
                ? Math.round((item.value / listing.summary.eligible) * 100)
                : null;
              return (
                <button
                  key={item.label}
                  type="button"
                  onClick={() => {
                    setStatus((current) => (current === item.key ? "" : item.key));
                    setPage(1);
                  }}
                  className="group flex flex-col gap-1.5 px-4 py-4 text-left transition-colors hover:bg-[var(--card)]/70"
                  style={active ? { background: "color-mix(in srgb, var(--academic-blue) 9%, var(--card))", boxShadow: "inset 0 -2px 0 var(--academic-blue)" } : undefined}
                  title={item.key ? `Click to filter by ${item.label.toLowerCase()}` : "Show all eligible students"}
                  aria-pressed={active}
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-muted text-[10px] font-bold uppercase tracking-wide truncate">{item.label}</span>
                    <Icon className="h-3.5 w-3.5 shrink-0" style={{ color: item.accent }} aria-hidden />
                  </div>
                  <p className="text-[1.6rem] font-extrabold tracking-tight text-[var(--ink)] tabular-nums leading-none">
                    {item.value.toLocaleString()}
                  </p>
                  {pct !== null && (
                    <p className="text-muted text-[10px] font-semibold tabular-nums">{pct}% of eligible</p>
                  )}
                  {item.key === "" && listing.summary.eligible > 0 && (
                    <p className="text-muted text-[10px] font-semibold">{listing.pageSize ?? 15} per page</p>
                  )}
                </button>
              );
            })}
          </div>
        </section>
      )}

      {/* Academic Term & Create a Term */}
      <section className="card overflow-hidden border border-[var(--line)] bg-[var(--elevated)] shadow-sm">
        <div className="grid divide-y divide-[var(--line)] lg:grid-cols-2 lg:divide-x lg:divide-y-0">
          {/* Academic Term Panel */}
          <div className="flex flex-col">
            <div className="flex items-center justify-between gap-3 border-b border-[var(--line)] bg-[var(--card)]/60 px-5 py-3.5">
              <h2 className="flex items-center gap-2 text-sm font-bold text-[var(--ink)]">
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-[var(--academic-blue)]/12 text-[var(--academic-blue)]">
                  <CalendarRange className="h-3.5 w-3.5" aria-hidden />
                </span>
                Academic Term
              </h2>
              {selectedTerm && (
                <span className={`badge ${selectedTerm.status === "open" ? "badge-claimed" : selectedTerm.status === "closed" ? "badge-neutral" : "badge-pending"}`}>
                  {selectedTerm.status === "open" ? "Active" : selectedTerm.status === "closed" ? "Closed" : "Draft"}
                </span>
              )}
            </div>

            <div className="flex flex-1 flex-col justify-between gap-4 p-5">
              <div className="space-y-4">
                <div className="space-y-1">
                  <label className="lbl" htmlFor="validation_term">
                    <CalendarDays className="h-3.5 w-3.5 shrink-0" aria-hidden />
                    <span>Selected Term</span>
                  </label>
                  <SelectField
                    id="validation_term"
                    className="inp w-full"
                    value={termId}
                    onChange={(event) => { setTermId(event.target.value); setPage(1); }}
                  >
                    {!terms.length && <option value="">No terms created</option>}
                    {terms.map((term) => (
                      <option key={term.id} value={term.id}>
                        {term.schoolYear} · {SEMESTER_LABEL[term.semester]} · {term.status}
                      </option>
                    ))}
                  </SelectField>
                </div>

                {selectedTerm && (
                  <div className="rounded-xl border border-[var(--line)] bg-[var(--card)]/60 px-4 py-3 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-bold text-[var(--ink)]">
                        {selectedTerm.schoolYear} · {SEMESTER_LABEL[selectedTerm.semester]}
                      </span>
                      <span className="text-muted inline-flex items-center gap-1.5">
                        <Calendar className="h-3.5 w-3.5 opacity-75" aria-hidden />
                        {selectedTerm.startsOn || selectedTerm.endsOn
                          ? `${selectedTerm.startsOn ?? "—"} to ${selectedTerm.endsOn ?? "—"}`
                          : "No term dates set"}
                      </span>
                    </div>
                    {selectedTerm.status === "closed" && (
                      <p className="text-muted mt-2 border-t border-[var(--line)] pt-2 leading-relaxed">
                        Closed terms cannot receive ordinary changes. Use Historical Validation Entry only when verifying a physical ID stamp/sticker.
                      </p>
                    )}
                  </div>
                )}
              </div>

              {selectedTerm && (selectedTerm.status === "draft" || selectedTerm.status === "open") && (
                <div className="flex flex-wrap items-center justify-end gap-2 border-t border-[var(--line)] pt-4">
                  {selectedTerm.status === "draft" && (
                    <button type="button" className="btn btn-primary btn-sm" onClick={() => setTermStatusPending("open")} disabled={busy}>
                      <Play className="h-3.5 w-3.5" aria-hidden /> Open term
                    </button>
                  )}
                  {selectedTerm.status === "open" && (
                    <button type="button" className="btn btn-outline btn-sm" onClick={() => setTermStatusPending("closed")} disabled={busy} style={{ borderColor: "var(--danger)", color: "var(--danger)" }}>
                      <Lock className="h-3.5 w-3.5" aria-hidden /> Close term
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Create a Term Panel */}
          <form className="flex flex-col" onSubmit={createTerm}>
            <div className="flex items-center justify-between gap-3 border-b border-[var(--line)] bg-[var(--card)]/60 px-5 py-3.5">
              <h2 className="flex items-center gap-2 text-sm font-bold text-[var(--ink)]">
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-[var(--academic-blue)]/12 text-[var(--academic-blue)]">
                  <CalendarPlus className="h-3.5 w-3.5" aria-hidden />
                </span>
                Create a Term
              </h2>
              <span className="text-muted text-[11px] font-semibold">Starts as draft</span>
            </div>

            <div className="flex flex-1 flex-col justify-between gap-4 p-5">
              <div className="grid gap-3.5 sm:grid-cols-2">
                <div className="space-y-1">
                  <label className="lbl" htmlFor="term_year">
                    <GraduationCap className="h-3.5 w-3.5 shrink-0" aria-hidden />
                    <span>School year</span>
                  </label>
                  <input
                    id="term_year"
                    className="inp w-full"
                    value={createYear}
                    onChange={(event) => setCreateYear(event.target.value)}
                    placeholder="2026-2027"
                    required
                  />
                </div>
                <div className="space-y-1">
                  <label className="lbl" htmlFor="term_semester">
                    <Layers className="h-3.5 w-3.5 shrink-0" aria-hidden />
                    <span>Semester</span>
                  </label>
                  <SelectField
                    id="term_semester"
                    className="inp w-full"
                    value={createSemester}
                    onChange={(event) => setCreateSemester(event.target.value as Term["semester"])}
                  >
                    <option value="first">First Semester</option>
                    <option value="second">Second Semester</option>
                  </SelectField>
                </div>
                <div className="space-y-1">
                  <label className="lbl" htmlFor="term_start">
                    <Calendar className="h-3.5 w-3.5 shrink-0" aria-hidden />
                    <span>Start date</span>
                  </label>
                  <DateTimePicker
                    id="term_start"
                    mode="date"
                    value={createStartsOn}
                    onValueChange={setCreateStartsOn}
                    required
                  />
                </div>
                <div className="space-y-1">
                  <label className="lbl" htmlFor="term_end">
                    <Calendar className="h-3.5 w-3.5 shrink-0" aria-hidden />
                    <span>End date</span>
                  </label>
                  <DateTimePicker
                    id="term_end"
                    mode="date"
                    value={createEndsOn}
                    onValueChange={setCreateEndsOn}
                    min={createStartsOn || undefined}
                    required
                  />
                </div>
              </div>

              {createDuplicate && (
                <p
                  className="rounded-md border px-3 py-2 text-xs leading-relaxed"
                  style={{ borderColor: "var(--danger)", background: "color-mix(in srgb, var(--danger) 8%, var(--card))", color: "var(--danger)" }}
                  role="alert"
                >
                  A {SEMESTER_LABEL[createDuplicate.semester]} {createDuplicate.schoolYear} term already exists ({statusWord(createDuplicate.status).toLowerCase()}). Each school year and semester can have only one term — choose the existing term above instead.
                </p>
              )}

              <div className="flex flex-wrap items-center justify-end gap-2 border-t border-[var(--line)] pt-4">
                <button type="submit" className="btn btn-primary btn-sm" disabled={busy || !!createDuplicate}>
                  Create draft term
                </button>
              </div>
            </div>
          </form>
        </div>
      </section>

      {selectedTerm ? (
        <>
          {/* Student Validation Register Card */}
          <section className="card overflow-hidden border border-[var(--line)] bg-[var(--elevated)] shadow-sm">
            <div className="border-b border-[var(--line)] bg-[var(--card)]/60 px-5 py-4">
              <div className="grid items-end gap-3.5 md:grid-cols-2 xl:grid-cols-[minmax(220px,1.4fr)_minmax(150px,0.8fr)_minmax(150px,0.8fr)_minmax(170px,0.9fr)_auto]">
                <form className="space-y-1" onSubmit={(event) => { event.preventDefault(); setSearch(searchText.trim()); setPage(1); }}>
                  <label className="lbl" htmlFor="validation_search">
                    <Search className="h-3.5 w-3.5 shrink-0" aria-hidden />
                    <span>Search Students</span>
                  </label>
                  <div className="relative">
                    <input
                      id="validation_search"
                      className="inp inp-with-action w-full"
                      value={searchText}
                      onChange={(event) => setSearchText(event.target.value)}
                      placeholder="Name, Student ID/LRN, or Control No.…"
                      aria-label="Search students"
                    />
                    {searchText && (
                      <button
                        type="button"
                        className="text-muted absolute right-1.5 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-full transition-colors hover:bg-[var(--line)] hover:text-[var(--ink)]"
                        aria-label="Clear student search"
                        onClick={() => { setSearchText(""); setSearch(""); setPage(1); }}
                      >
                        <X className="h-3.5 w-3.5" aria-hidden />
                      </button>
                    )}
                  </div>
                </form>

                <div className="space-y-1">
                  <label className="lbl" htmlFor="validation_filter_grade">
                    <GraduationCap className="h-3.5 w-3.5 shrink-0" aria-hidden />
                    <span>Grade Level</span>
                  </label>
                  <SelectField
                    id="validation_filter_grade"
                    className="inp w-full"
                    aria-label="Filter by grade"
                    value={grade}
                    onChange={(event) => { setGrade(event.target.value); setPage(1); }}
                  >
                    <option value="">All grades</option>
                    {GRADE_LEVELS.map((item) => <option key={item} value={item}>{item}</option>)}
                  </SelectField>
                </div>

                <div className="space-y-1">
                  <label className="lbl" htmlFor="validation_filter_strand">
                    <Layers className="h-3.5 w-3.5 shrink-0" aria-hidden />
                    <span>Track / Strand</span>
                  </label>
                  <SelectField
                    id="validation_filter_strand"
                    className="inp w-full"
                    aria-label="Filter by strand"
                    value={strand}
                    onChange={(event) => { setStrand(event.target.value); setPage(1); }}
                  >
                    <option value="">All strands</option>
                    {TRACK_STRANDS.map((item) => <option key={item} value={item}>{item}</option>)}
                  </SelectField>
                </div>

                <div className="space-y-1">
                  <label className="lbl" htmlFor="validation_filter_status">
                    <Filter className="h-3.5 w-3.5 shrink-0" aria-hidden />
                    <span>Validation Status</span>
                  </label>
                  <SelectField
                    id="validation_filter_status"
                    className="inp w-full"
                    aria-label="Filter by validation status"
                    value={status}
                    onChange={(event) => { setStatus(event.target.value); setPage(1); }}
                  >
                    {statusFilterOptions.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                  </SelectField>
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-1 md:col-span-2 xl:col-span-1">
                  {selectedTerm.status === "open" && (
                    <button
                      type="button"
                      className="btn btn-outline btn-sm"
                      onClick={() => void openBulk()}
                      disabled={busy || bulkLoading || bulkApplying || listing.summary.eligible === 0}
                      title="Update all records that are not yet validated or whose grade/strand snapshot is outdated"
                    >
                      <ListChecks className="h-3.5 w-3.5" aria-hidden /> {bulkLoading ? "Loading…" : "Bulk update"}
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn btn-primary min-h-[calc(19.6px+var(--d-inp-y)*2+2px)] px-3.5"
                    onClick={() => { setSearch(searchText.trim()); setPage(1); }}
                    aria-label="Search"
                    title="Search"
                  >
                    <Search className="h-4 w-4" aria-hidden />
                  </button>
                  {hasFilters && (
                    <button
                      type="button"
                      className="btn btn-ghost min-h-[calc(19.6px+var(--d-inp-y)*2+2px)] px-3.5"
                      onClick={() => { setSearchText(""); setSearch(""); setGrade(""); setStrand(""); setStatus(""); setPage(1); }}
                      aria-label="Clear filters"
                      title="Clear filters"
                    >
                      <X className="h-4 w-4" aria-hidden />
                    </button>
                  )}
                </div>
              </div>
            </div>

            {selectedTerm.status !== "open" && (
              <div className="flex items-center gap-2 border-b border-[var(--line)] bg-[var(--field-bg)]/50 px-5 py-2.5 text-xs text-muted">
                <Lock className="h-3.5 w-3.5 shrink-0" aria-hidden />
                <span>{selectedTerm.status === "closed" ? "This term is read-only." : "Open the draft term before recording validations."}</span>
              </div>
            )}

            {listing.rows.length === 0 ? (
              <div className="px-6 py-16 text-center">
                <div className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-2xl border border-[var(--line)] bg-[var(--field-bg)] text-muted">
                  <ShieldCheck className="h-7 w-7" aria-hidden />
                </div>
                <p className="font-bold text-base text-[var(--ink)]">No student records found</p>
                <p className="text-muted mx-auto mt-1 max-w-sm text-xs">
                  {listing.summary.eligible === 0
                    ? "No active approved, printed, or claimed students are eligible yet."
                    : "No students match your current filter criteria. Try adjusting or clearing the filters."}
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="tbl">
                  <thead>
                    <tr>
                      {sortTh("student", "Student")}
                      {sortTh("grade", "Grade / Strand")}
                      {sortTh("appStatus", "ID Status")}
                      {sortTh("validation", "Validation")}
                      {sortTh("validated", "Validated Date / By")}
                      <th className="!text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {sortedRows.map((row) => (
                      <tr key={row.id}>
                        <td>
                          <p className="font-bold text-[var(--ink)]">{studentName(row)}</p>
                          <p className="text-muted mt-0.5 font-mono text-[11px]">{row.studentIdNumber} · {row.applicationCode}</p>
                        </td>
                        <td className="text-xs">{row.gradeLevel}{row.trackStrand ? ` · ${row.trackStrand}` : ""}</td>
                        <td className="text-xs capitalize">{row.applicationStatus}</td>
                        <td>
                          <span className={`badge ${row.validationStatus === "validated" ? "badge-approved" : row.validationStatus === "not_yet_validated" ? "badge-pending" : "badge-neutral"}`}>
                            {STATUS_LABEL[row.validationStatus]}
                          </span>
                          {row.reason && <p className="text-muted mt-1 max-w-48 truncate text-xs" title={row.reason}>{row.reason}</p>}
                          {row.source === "physical_id_stamp" && (
                            <p className="mt-1 text-[11px] font-semibold text-[var(--academic-blue)]">
                              Historical physical ID stamp/sticker{row.physicalValidatedOn ? ` · original date ${row.physicalValidatedOn}` : " · original date unknown"}
                            </p>
                          )}
                        </td>
                        <td className="text-xs">
                          {row.validationStatus === "validated" ? (
                            <>
                              <p className="font-medium text-[var(--ink)]">{dateLabel(row.validatedAt)}</p>
                              <p className="text-muted mt-0.5">{row.validatingAdminName || "Administrator"}</p>
                            </>
                          ) : <span className="text-muted">—</span>}
                        </td>
                        <td className="!text-right">
                          <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                            <button type="button" className="btn btn-outline btn-sm" disabled={selectedTerm.status !== "open"} onClick={() => openAction(row)}>
                              <BadgeCheck className="h-3.5 w-3.5" aria-hidden /> Update
                            </button>
                            <button
                              type="button"
                              className="btn btn-ghost btn-sm"
                              disabled={row.validationStatus !== "not_yet_validated"}
                              onClick={() => openAction(row, "entry")}
                              title={row.validationStatus !== "not_yet_validated" ? "A record already exists; use the historical correction action if this term is closed." : undefined}
                            >
                              Historical Entry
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

            <div className="flex items-center justify-between border-t border-[var(--line)] bg-[var(--card)]/40 px-5 py-3 text-xs">
              <span className="text-muted">
                {listing.total ? `Showing ${(page - 1) * listing.pageSize + 1}–${Math.min(page * listing.pageSize, listing.total)} of ${listing.total}` : "No results"}
              </span>
              <div className="flex items-center gap-2">
                <button type="button" className="btn btn-outline btn-sm" disabled={page <= 1} onClick={() => setPage((value) => value - 1)} aria-label="Previous page">
                  <ChevronLeft className="h-4 w-4" aria-hidden />
                </button>
                <button type="button" className="btn btn-outline btn-sm" disabled={page * listing.pageSize >= listing.total} onClick={() => setPage((value) => value + 1)} aria-label="Next page">
                  <ChevronRight className="h-4 w-4" aria-hidden />
                </button>
              </div>
            </div>
          </section>

          <p className="text-muted text-xs leading-relaxed">
            Digital records do not update a physical card already printed. Use the school-approved stamp/signature process or an authorized reissue.
          </p>
        </>
      ) : (
        <section className="card border border-[var(--line)] bg-[var(--elevated)] px-6 py-12 text-center shadow-sm">
          <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl border border-[var(--line)] bg-[var(--field-bg)] text-[var(--academic-blue)]">
            <CalendarPlus className="h-6 w-6" aria-hidden />
          </div>
          <p className="font-bold text-[var(--ink)]">Create an academic term to begin</p>
          <p className="text-muted mt-1 text-sm">New terms start as Draft and never validate students automatically.</p>
        </section>
      )}

      <Modal
        isOpen={termStatusPending !== null}
        onClose={() => setTermStatusPending(null)}
        title={termStatusPending === "open" ? "Open academic term" : "Close academic term"}
        size="md"
        panelClassName={termStatusPending === "open" ? "modal-header-centered" : ""}
        preventCloseWhileBusy={busy}
      >
        <div className="space-y-5">
          <div className="space-y-1.5">
            <p className="text-sm font-semibold text-[var(--ink)]">
              {termStatusPending === "open" ? "Open" : "Close"} {termLabel}?
            </p>
            {termDates && <p className="text-xs text-muted">{termDates}</p>}
            <p className="text-sm leading-relaxed text-muted">
              {termStatusPending === "open"
                ? "Validation updates will be enabled for this term."
                : "The term will become read-only. Ordinary validation changes can no longer be recorded."}
            </p>
          </div>

          {termStatusPending === "open" && openDuplicate && (
            <p
              className="rounded-md border px-3 py-2 text-xs leading-relaxed"
              style={{ borderColor: "var(--danger)", background: "color-mix(in srgb, var(--danger) 8%, var(--card))", color: "var(--danger)" }}
              role="alert"
            >
              An active {termLabel} term already exists. Close it before opening this draft.
            </p>
          )}

          <div className="flex justify-end gap-2">
            <button type="button" className="btn btn-outline" onClick={() => setTermStatusPending(null)} disabled={busy}>
              Cancel
            </button>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => termStatusPending && void applyTermStatus(termStatusPending)}
              disabled={busy || (termStatusPending === "open" && !!openDuplicate)}
            >
              {busy ? "Saving…" : termStatusPending === "open" ? "Open term" : "Close term"}
            </button>
          </div>
        </div>
      </Modal>

      <Modal
        isOpen={bulkOpen}
        onClose={() => { setBulkOpen(false); setBulkTargets([]); }}
        title="Bulk update records"
        size="xl"
        panelClassName="modal-header-centered"
        preventCloseWhileBusy={bulkApplying}
        headerContent={
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
            <span>
              <span className="font-bold text-[var(--ink)]">{bulkTargets.length}</span> <span className="text-muted">to update</span>
            </span>
            <span className="text-muted" aria-hidden>·</span>
            <span>
              <span className="font-bold text-[var(--ink)]">{bulkFresh}</span> <span className="text-muted">new</span>
            </span>
            <span className="text-muted" aria-hidden>·</span>
            <span>
              <span className="font-bold text-[var(--ink)]">{bulkOutdated}</span> <span className="text-muted">outdated</span>
            </span>
          </div>
        }
        footer={
          <>
            <button type="button" className="btn btn-outline" onClick={() => { setBulkOpen(false); setBulkTargets([]); }} disabled={bulkApplying}>
              Cancel
            </button>
            <button type="button" className="btn btn-primary" onClick={() => void applyBulk()} disabled={bulkApplying || bulkTargets.length === 0}>
              {bulkApplying ? "Updating…" : `Update ${bulkTargets.length} records`}
            </button>
          </>
        }
      >
        <div>
          <p className="text-sm leading-relaxed text-muted">
            Records needing an update for this term. New records will be marked validated; outdated records will have their grade/strand snapshot refreshed to match the application.
          </p>
          <div className="mt-3 overflow-x-auto rounded-md border" style={{ borderColor: "var(--line)" }}>
            <table className="tbl">
              <thead>
                <tr>
                  <th>Student</th>
                  <th>Grade / Strand</th>
                  <th>Update</th>
                </tr>
              </thead>
              <tbody>
                {bulkPageTargets.map((target) => (
                  <tr key={target.id}>
                    <td>
                      <p className="font-bold text-[var(--ink)]">{studentName(target)}</p>
                      <p className="text-muted mt-0.5 font-mono text-[11px]">{target.studentIdNumber} · {target.applicationCode}</p>
                    </td>
                    <td className="text-xs">{target.gradeLevel}{target.trackStrand ? ` · ${target.trackStrand}` : ""}</td>
                    <td>
                      <span className={`badge ${target.kind === "new" ? "badge-pending" : "badge-neutral"}`}>
                        {target.kind === "new" ? "Not yet validated" : "Outdated"}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="flex items-center justify-between pt-3 text-xs">
            <span className="text-muted">
              {bulkTargets.length ? `Showing ${(bulkPageSafe - 1) * BULK_PAGE_SIZE + 1}–${Math.min(bulkPageSafe * BULK_PAGE_SIZE, bulkTargets.length)} of ${bulkTargets.length}` : "No records"}
            </span>
            <div className="flex items-center gap-2">
              <button type="button" className="btn btn-outline btn-sm" disabled={bulkPageSafe <= 1} onClick={() => setBulkPage((value) => Math.max(1, value - 1))} aria-label="Previous page">
                <ChevronLeft className="h-4 w-4" aria-hidden />
              </button>
              <button type="button" className="btn btn-outline btn-sm" disabled={bulkPageSafe >= bulkPageCount} onClick={() => setBulkPage((value) => Math.min(bulkPageCount, value + 1))} aria-label="Next page">
                <ChevronRight className="h-4 w-4" aria-hidden />
              </button>
            </div>
          </div>
        </div>
      </Modal>

      {activeRow && selectedTerm && (
        <Modal
          isOpen={!!activeRow}
          onClose={() => setActiveRow(null)}
          title={
            historicalCorrection
              ? "Correct closed-term historical record"
              : historicalEntry ? "Historical Validation Entry" : "Update semester record"
          }
          size="lg"
          panelClassName="modal-header-centered"
          preventCloseWhileBusy={busy}
        >
          <form onSubmit={saveAction} className="space-y-4">
            <div className="space-y-1">
              <p className="text-muted text-xs">{studentName(activeRow)} · {activeRow.studentIdNumber}</p>
              <p className="text-xs font-semibold">{selectedTerm.schoolYear} · {SEMESTER_LABEL[selectedTerm.semester]}</p>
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
            {!historicalAction && (
              <div>
                <label className="lbl" htmlFor="validation_action">Action</label>
                <SelectField id="validation_action" className="inp" value={action} onChange={(event) => setAction(event.target.value)}>
                  {activeRow.validationStatus !== "validated" && <option value="validated">Validated (official enrollment confirmed)</option>}
                  <option value="not_enrolled">Not enrolled</option>
                  <option value="exempt">Exempt</option>
                  {activeRow.validationStatus === "validated" && <option value="revoked">Revoke validation</option>}
                  {activeRow.validationStatus !== "not_yet_validated" && <option value="correct">Correct grade/strand snapshot</option>}
                </SelectField>
              </div>
            )}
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
        </Modal>
      )}
    </div>
  );
}
