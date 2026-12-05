import { asc, desc, eq, inArray, sql } from "drizzle-orm";
import CountIndicator from "@/components/live-sync";
import { CalendarClock, ChevronRight, Printer } from "lucide-react";
import SortIcon from "@/components/sort-icon";
import QuickTip from "@/components/quick-tip";
import Link from "next/link";
import { redirect } from "next/navigation";
import { db } from "@/db";
import { applicationListColumns } from "@/db/columns";
import { academicTerms, adminUsers, printBatches, studentApplications, studentTermValidations, type CardValidationSnapshot } from "@/db/schema";
import { getAdminContext } from "@/lib/auth";
import { formatDateTime, fullName } from "@/lib/format";
import { getTemplateConfig, normalizeTemplateSnapshot, templateSnapshot } from "@/lib/template";
import { ADMIN_PAGE_SIZE } from "@/lib/admin-pagination";
import { buildPrintQueryHref, clampPage, parsePositivePage } from "@/lib/print-pagination";
import { readyToPrintBaseWhere } from "@/lib/unread";
import PrintSelect from "./print-select";
import BatchProgressCell from "./batch-progress-cell";
import BatchRow from "./batch-row";
import { listSummariesForBatches } from "@/lib/print-progress";
import { ListCard, ListLink, Pager } from "@/components/list-card";

export const dynamic = "force-dynamic";

export const metadata = { title: "Batch Print" };

const PAGE_SIZE = ADMIN_PAGE_SIZE;
const BATCH_PAGE_SIZE = 5;

export default async function PrintSelectPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const ctx = await getAdminContext();
  if (!ctx) redirect("/admin/login");
  const params = await searchParams;
  const rawPage = Array.isArray(params.page) ? params.page[0] : params.page;
  const rawBatchPage = Array.isArray(params.batchPage) ? params.batchPage[0] : params.batchPage;
  const rawDateOrder = Array.isArray(params.dateOrder) ? params.dateOrder[0] : params.dateOrder;
  const dateOrder = rawDateOrder === "oldest" ? "oldest" : "newest";
  const rawSortBy = Array.isArray(params.sortBy) ? params.sortBy[0] : params.sortBy;
  const rawSortDir = Array.isArray(params.sortDir) ? params.sortDir[0] : params.sortDir;
  const sortBy = typeof rawSortBy === "string" && ["cards", "template", "created"].includes(rawSortBy) ? rawSortBy : "";
  const sortDir = rawSortDir === "desc" ? "desc" : "asc";
  const requestedPage = parsePositivePage(rawPage);
  const requestedBatchPage = parsePositivePage(rawBatchPage);
  // Shared with the Batch Print unread query so the badge count and the
  // Ready to Print list always use the same eligibility predicate. The page
  // lists every approved, unbatched application; the unread query adds the
  // "newly approved after the marker" timestamp rule on top of this.
  const readyToPrint = readyToPrintBaseWhere();

  const [[{ totalApproved }], [{ totalBatches }], templateRow] = await Promise.all([
    db
      .select({ totalApproved: sql<number>`count(*)` })
      .from(studentApplications)
      .where(readyToPrint),
    db.select({ totalBatches: sql<number>`count(*)` }).from(printBatches),
    getTemplateConfig(),
  ]);
  const template = normalizeTemplateSnapshot(templateSnapshot(templateRow));
  const templateVersion = templateRow.version;
  const pagePagination = clampPage(requestedPage, Number(totalApproved), PAGE_SIZE);
  const totalPages = pagePagination.totalPages;
  const batchPagination = clampPage(requestedBatchPage, Number(totalBatches), BATCH_PAGE_SIZE);
  const { totalPages: batchTotalPages, page: batchPage } = batchPagination;
  const page = pagePagination.page;
  const [recentBatches, approved] = await Promise.all([
    db
      .select({ batch: printBatches, admin: adminUsers })
      .from(printBatches)
      .leftJoin(adminUsers, eq(adminUsers.id, printBatches.createdByAdminId))
      .orderBy(
        sortBy === "cards"
          ? sortDir === "asc" ? asc(printBatches.cardCount) : desc(printBatches.cardCount)
          : sortBy === "template"
            ? sortDir === "asc" ? asc(printBatches.templateVersion) : desc(printBatches.templateVersion)
            : sortBy === "created"
              ? sortDir === "asc" ? asc(sql`COALESCE(${printBatches.printedAt}, ${printBatches.createdAt})`) : desc(sql`COALESCE(${printBatches.printedAt}, ${printBatches.createdAt})`)
              : dateOrder === "oldest"
                ? asc(sql`COALESCE(${printBatches.printedAt}, ${printBatches.createdAt})`)
                : desc(sql`COALESCE(${printBatches.printedAt}, ${printBatches.createdAt})`),
        desc(printBatches.id),
      )
      .limit(BATCH_PAGE_SIZE)
      .offset(batchPagination.offset),
    db
      .select(applicationListColumns)
      .from(studentApplications)
      .where(readyToPrint)
      .orderBy(dateOrder === "oldest" ? asc(studentApplications.approvedAt) : desc(studentApplications.approvedAt), desc(studentApplications.id))
      .limit(PAGE_SIZE)
      .offset(pagePagination.offset),
  ]);
  const summaries = await listSummariesForBatches(recentBatches.map(({ batch }) => batch));
  const summaryById = new Map(summaries.map((entry) => [entry.batchId, entry]));

  const validationRows = approved.length
    ? await db.select({
        applicationId: studentTermValidations.studentApplicationId,
        academicTermId: academicTerms.id,
        schoolYear: academicTerms.schoolYear,
        semester: academicTerms.semester,
        status: studentTermValidations.status,
        source: studentTermValidations.source,
        physicalValidatedOn: studentTermValidations.physicalValidatedOn,
        gradeLevelAtValidation: studentTermValidations.gradeLevelAtValidation,
        trackStrandAtValidation: studentTermValidations.trackStrandAtValidation,
      })
      .from(studentTermValidations)
      .innerJoin(academicTerms, eq(academicTerms.id, studentTermValidations.academicTermId))
      .where(inArray(studentTermValidations.studentApplicationId, approved.map((application) => application.id)))
    : [];
  const validationsByApplication = new Map<number, CardValidationSnapshot[]>();
  for (const { applicationId, ...validation } of validationRows) {
    const records = validationsByApplication.get(applicationId) ?? [];
    records.push(validation);
    validationsByApplication.set(applicationId, records);
  }

  const serialized = approved.map((a) => ({
    id: a.id,
    code: a.applicationCode,
    studentIdNumber: a.studentIdNumber,
    name: fullName(a),
    gradeLevel: a.gradeLevel,
    trackStrand: a.trackStrand,
    validations: validationsByApplication.get(a.id) ?? [],
    approvedAt: a.approvedAt ? a.approvedAt.toISOString() : null,
  }));

  const batchHref = (over: Record<string, string | undefined>, resetPages = false) => {
    return buildPrintQueryHref("/admin/print", {
      dateOrder,
      sortBy,
      sortDir,
      page: resetPages ? undefined : String(page),
      batchPage: resetPages ? undefined : String(batchPage),
    }, over, resetPages);
  };

  return (
    <div className="mx-auto max-w-7xl space-y-6 pb-12">
      {/* Breadcrumb & Page Head */}
      <div className="space-y-2">
        <nav className="flex items-center gap-1.5 text-xs text-muted font-medium" aria-label="Breadcrumb">
          <Link href="/admin" className="hover:text-[var(--ink)] transition-colors">
            Dashboard
          </Link>
          <ChevronRight className="h-3.5 w-3.5 opacity-60" aria-hidden />
          <span className="text-[var(--ink)] font-semibold">Batch Print</span>
        </nav>

        <div className="flex flex-wrap items-center justify-between gap-4 pt-1">
          <div className="min-w-0 flex-1">
            <h1 className="flex items-center gap-2.5 text-2xl font-extrabold tracking-tight text-[var(--ink)]">
              <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[var(--academic-blue)]/12 text-[var(--academic-blue)] ring-1 ring-[var(--academic-blue)]/20 shadow-xs">
                <Printer className="h-5 w-5" aria-hidden />
              </span>
              Batch Printing
            </h1>
            <p className="text-muted text-sm mt-1">
              Select approved applications, confirm the batch, and print CR80 ID cards. A batch records the template version used — for example at the end of each month — and each record can be printed exactly once.
            </p>
          </div>

          <CountIndicator section="print" total={Number(totalApproved)} singular="Ready to Print" plural="Ready to Print" />
        </div>

        <QuickTip
          className="mt-1"
          items={[
            "Tick only approved applications you are ready to print now.",
            "Confirm each student's current grade and strand against official school information before creating the batch.",
          ]}
        />
      </div>

      <ListCard className="card overflow-hidden border border-[var(--line)] bg-[var(--elevated)] shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--line)] bg-[var(--card)]/60 px-5 py-3.5">
          <h2 className="flex items-center gap-2 text-sm font-bold text-[var(--ink)]">
            <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-[var(--academic-blue)]/12 text-[var(--academic-blue)]">
              <CalendarClock className="h-3.5 w-3.5" aria-hidden />
            </span>
            Recent Batches
          </h2>
          <ListLink
            href={batchHref({ dateOrder: dateOrder === "newest" ? "oldest" : "newest", sortBy: undefined, sortDir: undefined }, true)}
            className="inline-flex items-center gap-1.5 rounded-full border border-[var(--line)] bg-[var(--elevated)] px-3 py-1 text-xs font-semibold text-[var(--ink)] no-underline transition-colors hover:border-[var(--academic-blue)]"
          >
            {dateOrder === "newest" ? "Newest first" : "Oldest first"}
            <SortIcon active dir={dateOrder === "newest" ? "desc" : "asc"} />
          </ListLink>
        </div>
        {recentBatches.length === 0 ? (
          <div className="px-6 py-16 text-center">
            <div className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-[var(--field-bg)] border border-[var(--line)] text-muted">
              <CalendarClock className="h-7 w-7" aria-hidden />
            </div>
            <p className="font-bold text-base text-[var(--ink)]">No print batches yet</p>
            <p className="text-muted mt-1 text-xs max-w-sm mx-auto">
              Batches you create appear here with their template version and print progress.
            </p>
          </div>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="tbl">
              <thead>
                <tr>
                  <th>Batch Code</th>
                  <th aria-sort={sortBy === "cards" ? (sortDir === "asc" ? "ascending" : "descending") : "none"}>
                    <ListLink href={batchHref({ sortBy: "cards", sortDir: sortBy === "cards" && sortDir === "asc" ? "desc" : "asc", batchPage: undefined })} className="inline-flex items-center gap-1.5 no-underline font-bold transition-colors">
                      Cards <SortIcon active={sortBy === "cards"} dir={sortDir} />
                    </ListLink>
                  </th>
                  <th aria-sort={sortBy === "template" ? (sortDir === "asc" ? "ascending" : "descending") : "none"}>
                    <ListLink href={batchHref({ sortBy: "template", sortDir: sortBy === "template" && sortDir === "asc" ? "desc" : "asc", batchPage: undefined })} className="inline-flex items-center gap-1.5 no-underline font-bold transition-colors">
                      Template <SortIcon active={sortBy === "template"} dir={sortDir} />
                    </ListLink>
                  </th>
                  <th>Created By</th>
                  <th aria-sort={sortBy === "created" ? (sortDir === "asc" ? "ascending" : "descending") : "none"}>
                    <ListLink href={batchHref({ sortBy: "created", sortDir: sortBy === "created" && sortDir === "asc" ? "desc" : "asc", batchPage: undefined })} className="inline-flex items-center gap-1.5 no-underline font-bold transition-colors">
                      Created / Printed <SortIcon active={sortBy === "created"} dir={sortDir} />
                    </ListLink>
                  </th>
                  <th>Progress</th>
                  <th className="!text-right">Action</th>
                </tr>
              </thead>
              <tbody>
                {recentBatches.map(({ batch, admin }) => (
                  <BatchRow key={batch.id} batchId={batch.id} code={batch.batchCode}>
                    <td className="font-mono text-xs font-bold">{batch.batchCode}</td>
                    <td>{batch.cardCount}</td>
                    <td className="text-xs">v{batch.templateVersion}</td>
                    <td className="text-xs">{admin?.fullName || "—"}</td>
                    <td className="text-muted text-xs">
                      {batch.printedAt
                        ? `Printed ${formatDateTime(batch.printedAt)}`
                        : `Created ${formatDateTime(batch.createdAt)}`}
                    </td>
                    <td>
                      <BatchProgressCell summary={summaryById.get(batch.id) ?? null} />
                    </td>
                    <td className="!text-right">
                      <Link href={`/admin/print/${batch.id}`} className="btn btn-outline btn-sm" target="_blank">
                        <Printer className="h-3.5 w-3.5" aria-hidden /> Print
                      </Link>
                    </td>
                  </BatchRow>
                ))}
              </tbody>
            </table>
          </div>
          {batchTotalPages > 1 && (
            <Pager
              basePath="/admin/print"
              params={{ dateOrder, sortBy, sortDir, page: page > 1 ? String(page) : undefined }}
              pageParam="batchPage"
              page={batchPage}
              totalPages={batchTotalPages}
              summary={`${BATCH_PAGE_SIZE} per page`}
            />
          )}
          </>
        )}
      </ListCard>

      <ListCard className="card overflow-hidden border border-[var(--line)] bg-[var(--elevated)] shadow-sm">
        <PrintSelect
          key={page}
          applications={serialized}
          csrfToken={ctx!.csrfToken}
          template={template}
          templateVersion={templateVersion}
        />
        {Number(totalApproved) > 0 && (
          <Pager
            basePath="/admin/print"
            params={{
              dateOrder,
              sortBy: sortBy || undefined,
              sortDir: sortBy ? sortDir : undefined,
              batchPage: batchPage > 1 ? String(batchPage) : undefined,
            }}
            page={page}
            totalPages={totalPages}
            summary={`${PAGE_SIZE} per page`}
          />
        )}
      </ListCard>
    </div>
  );
}
