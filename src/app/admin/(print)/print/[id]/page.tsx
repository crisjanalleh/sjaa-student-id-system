import { asc, eq } from "drizzle-orm";
import { ArrowLeft, Info } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { db } from "@/db";
import {
  adminUsers,
  printBatchItems,
  printBatches,
  studentApplications,
} from "@/db/schema";
import { IdCard } from "@/components/id-card";
import { formatDateTime } from "@/lib/format";
import { normalizeTemplateSnapshot } from "@/lib/template";
import PrintWorkflow from "./print-workflow";
import { getPrintDetail } from "@/lib/print-progress";
import { getAdminContext } from "@/lib/auth";
import { idCardDataFromApplication } from "@/lib/id-card-data";
import { validationGridFor } from "@/lib/id-validation-grid";

export const dynamic = "force-dynamic";

export const metadata = { title: "Print Batch Output" };

function chunks<T>(items: T[], pageSize: number): T[][] {
  const pages: T[][] = [];
  for (let index = 0; index < items.length; index += pageSize) {
    pages.push(items.slice(index, index + pageSize));
  }
  return pages;
}

export default async function PrintBatchOutputPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id: rawId } = await params;
  const id = Number.parseInt(rawId, 10);
  if (!Number.isInteger(id) || id <= 0) notFound();
  const ctx = await getAdminContext();
  if (!ctx) notFound();

  const batchRows = await db
    .select({ batch: printBatches, creator: adminUsers })
    .from(printBatches)
    .leftJoin(adminUsers, eq(adminUsers.id, printBatches.createdByAdminId))
    .where(eq(printBatches.id, id))
    .limit(1);
  if (!batchRows[0]) notFound();
  const { batch, creator } = batchRows[0];

  // Data isolation: only applications captured into THIS batch are rendered.
  const items = await db
    .select({ app: studentApplications, cardSnapshot: printBatchItems.cardSnapshot })
    .from(printBatchItems)
    .innerJoin(studentApplications, eq(studentApplications.id, printBatchItems.applicationId))
    .where(eq(printBatchItems.batchId, id))
    .orderBy(asc(printBatchItems.id));

  const template = normalizeTemplateSnapshot(batch.templateSnapshot);
  const templateDocument = template.document;
  const cardsPerPage = 9;
  const pages = chunks(items, cardsPerPage);
  const validationWarningCount = items.reduce((total, { app, cardSnapshot }) => {
    if (cardSnapshot?.version !== 1) return total;
    const data = cardSnapshot.cardData ?? idCardDataFromApplication(app);
    return total + validationGridFor(
      template.schoolYear,
      data.gradeLevel,
      cardSnapshot.validations ?? [],
    ).outOfRange.length;
  }, 0);

  function cardProps(item: (typeof items)[number]) {
    const { app, cardSnapshot } = item;
    const currentSnapshot = cardSnapshot?.version === 1 ? cardSnapshot : null;
    const photoStorageKey = currentSnapshot ? currentSnapshot.photoStorageKey : app.photoStorageKey;
    return {
      data: currentSnapshot?.cardData ?? idCardDataFromApplication(app),
      photoUrl: photoStorageKey ? `/api/admin/applications/${app.id}/photo` : null,
      validations: currentSnapshot?.validations ?? [],
      legacyValidationOutput: cardSnapshot?.version === 0 && cardSnapshot.legacyOutput === true,
    };
  }

  return (
    <div className="print-output-page min-h-screen" style={{ background: "var(--bg)", color: "var(--ink)" }}>
      {/* Screen-only toolbar */}
      <div
        className="no-print sticky top-0 z-20 flex flex-wrap items-center gap-3 border-b px-4 py-3"
        style={{ borderColor: "var(--line)", background: "var(--card)", color: "var(--ink)" }}
      >
        <Link href="/admin/print" className="btn btn-ghost btn-sm">
          <ArrowLeft className="h-4 w-4" aria-hidden /> Back
        </Link>
        <div className="flex-1">
          <p className="text-sm font-bold">
            Batch <span className="font-mono">{batch.batchCode}</span>
          </p>
          <p className="text-muted text-xs">
            {items.length} card{items.length === 1 ? "" : "s"} · Template v{batch.templateVersion} ·{" "}
            {creator ? creator.fullName : "—"} ·{" "}
            {batch.printedAt ? `Printed ${formatDateTime(batch.printedAt)}` : `Created ${formatDateTime(batch.createdAt)}`}
          </p>
        </div>
      </div>

      <PrintWorkflow
        batchId={batch.id}
        batchCode={batch.batchCode}
        printedAt={batch.printedAt?.toISOString() ?? null}
        csrfToken={ctx.csrfToken}
        initial={await getPrintDetail(batch.id)}
        orientation={template.orientation}
        missingPhotos={items.filter(({ app, cardSnapshot }) =>
          !(cardSnapshot?.version === 1 ? cardSnapshot.photoStorageKey : app.photoStorageKey),
        ).length}
        frontSets={pages.map((pageItems, pageIndex) =>
          pageItems.map((item) => (
            <IdCard
              key={`f-${pageIndex}-${item.app.id}`}
              variant="front"
              template={template}
              document={templateDocument}
              legacy={!templateDocument}
              {...cardProps(item)}
            />
          )),
        )}
        backSets={pages.map((pageItems, pageIndex) =>
          pageItems.map((item) => (
            <IdCard
              key={`b-${pageIndex}-${item.app.id}`}
              variant="back"
              template={template}
              document={templateDocument}
              legacy={!templateDocument}
              {...cardProps(item)}
            />
          )),
        )}
        notice={
          <div className="no-print mx-auto mb-4 mt-4 flex max-w-4xl items-start gap-2 rounded-md border px-4 py-3 text-xs leading-relaxed" style={{ borderColor: "var(--line-strong)", background: "var(--card)", color: "var(--muted)" }}>
            <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
            <span>
              {validationWarningCount > 0 && (
                <strong className="mb-2 block text-amber-700">
                  Warning: {validationWarningCount} validation record{validationWarningCount === 1 ? "" : "s"} fall outside the school-year rows shown on these cards and will not be displayed.
                </strong>
              )}
              Cards are laid out at exact CR80 size ({template.orientation === "portrait" ? "53.98 × 85.60" : "85.60 × 53.98"}&nbsp;mm). In the print
              dialog choose A4, 100% scale, and disable browser headers/footers. The front
              sheet and back sheet are separated by an automatic page break for duplex ID
              card printing workflows.
            </span>
          </div>
        }
      />
    </div>
  );
}
