import { asc, desc, sql } from "drizzle-orm";
import CountIndicator from "@/components/live-sync";
import { ChevronRight, QrCode } from "lucide-react";
import Link from "next/link";
import { db } from "@/db";
import { applicationAccessTokens } from "@/db/schema";
import { getAdminContext } from "@/lib/auth";
import { SCHOOL } from "@/lib/config";
import QrManager from "./qr-manager";
import { ADMIN_PAGE_SIZE } from "@/lib/admin-pagination";

export const dynamic = "force-dynamic";

export const metadata = { title: "QR Code Generator" };

// School years start in June: January-May still belongs to the school year that began the previous year.
function currentSchoolYears(): string[] {
  const manila = new Date(Date.now() + 8 * 3_600_000);
  const startYear = manila.getUTCMonth() < 5 ? manila.getUTCFullYear() - 1 : manila.getUTCFullYear();
  return [startYear, startYear + 1].map((y) => `SY ${y}-${y + 1}`);
}

export default async function QrPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const ctx = await getAdminContext();
  const params = await searchParams;
  const rawOrder = Array.isArray(params.dateOrder) ? params.dateOrder[0] : params.dateOrder;
  const rawPage = Array.isArray(params.page) ? params.page[0] : params.page;
  const dateOrder = rawOrder === "oldest" ? "oldest" : "newest";
  const rawSortBy = Array.isArray(params.sortBy) ? params.sortBy[0] : params.sortBy;
  const rawSortDir = Array.isArray(params.sortDir) ? params.sortDir[0] : params.sortDir;
  const sortBy = typeof rawSortBy === "string" && ["label", "status", "uses", "created"].includes(rawSortBy) ? rawSortBy : "";
  const sortDir = rawSortDir === "desc" ? "desc" : "asc";
  const requestedPage = Math.max(1, Number.parseInt(rawPage || "1", 10) || 1);
  const [{ total }] = await db.select({ total: sql<number>`count(*)` }).from(applicationAccessTokens);
  const totalPages = Math.max(1, Math.ceil(Number(total) / ADMIN_PAGE_SIZE));
  const page = Math.min(requestedPage, totalPages);
  const tokens = await db
    .select({ token: applicationAccessTokens })
    .from(applicationAccessTokens)
    .orderBy(
      sortBy === "label"
        ? sortDir === "asc" ? asc(applicationAccessTokens.label) : desc(applicationAccessTokens.label)
        : sortBy === "status"
          ? sortDir === "asc" ? asc(applicationAccessTokens.revokedAt) : desc(applicationAccessTokens.revokedAt)
          : sortBy === "uses"
            ? sortDir === "asc" ? asc(applicationAccessTokens.useCount) : desc(applicationAccessTokens.useCount)
            : sortBy === "created"
              ? sortDir === "asc" ? asc(applicationAccessTokens.createdAt) : desc(applicationAccessTokens.createdAt)
              : dateOrder === "oldest" ? asc(applicationAccessTokens.createdAt) : desc(applicationAccessTokens.createdAt),
      desc(applicationAccessTokens.id),
    )
    .limit(ADMIN_PAGE_SIZE)
    .offset((page - 1) * ADMIN_PAGE_SIZE);

  const serialized = tokens.map(({ token }) => ({
    id: token.id,
    label: token.label,
    createdAt: token.createdAt.toISOString(),
    expiresAt: token.expiresAt ? token.expiresAt.toISOString() : null,
    revokedAt: token.revokedAt ? token.revokedAt.toISOString() : null,
    lastUsedAt: token.lastUsedAt ? token.lastUsedAt.toISOString() : null,
    useCount: token.useCount,
  }));

  const schoolYears = currentSchoolYears();

  return (
    <div className="mx-auto max-w-7xl space-y-6 pb-12">
      <div className="space-y-2">
        <nav className="flex items-center gap-1.5 text-xs text-muted font-medium" aria-label="Breadcrumb">
          <Link href="/admin" className="hover:text-[var(--ink)] transition-colors">
            Dashboard
          </Link>
          <ChevronRight className="h-3.5 w-3.5 opacity-60" aria-hidden />
          <span className="text-[var(--ink)] font-semibold">QR Codes</span>
        </nav>

        <div className="flex flex-wrap items-center justify-between gap-4 pt-1">
          <div>
            <h1 className="flex items-center gap-2.5 text-2xl font-extrabold tracking-tight text-[var(--ink)]">
              <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[var(--academic-blue)]/12 text-[var(--academic-blue)] ring-1 ring-[var(--academic-blue)]/20 shadow-xs">
                <QrCode className="h-5 w-5" aria-hidden />
              </span>
              Application QR Codes
            </h1>
            <p className="text-muted text-sm mt-1">
              Generate revocable, time-limited access tokens for the public application form and export them as high-resolution QR codes.
            </p>
          </div>

          <CountIndicator section="qr" total={Number(total)} singular="Code" />
        </div>
      </div>

      <QrManager tokens={serialized} csrfToken={ctx!.csrfToken} dateOrder={dateOrder}
        sortBy={sortBy}
        sortDir={sortDir}
        page={page} totalPages={totalPages} schoolYears={schoolYears} school={{ name: SCHOOL.name, address: SCHOOL.address, motto: SCHOOL.motto }} renderNowMs={Date.now()} />
    </div>
  );
}
