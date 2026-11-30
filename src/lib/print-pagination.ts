export function parsePositivePage(raw: string | undefined): number {
  if (raw === undefined || raw === "") return 1;
  if (!/^\d+$/.test(raw)) return 1;
  const value = Number(raw);
  return Number.isSafeInteger(value) && value > 0 ? value : 1;
}

export function clampPage(requestedPage: number, totalRows: number, pageSize: number): {
  page: number;
  totalPages: number;
  offset: number;
} {
  const safeMaximumPage = Math.floor(Number.MAX_SAFE_INTEGER / pageSize) + 1;
  const totalPages = Math.min(
    safeMaximumPage,
    Math.max(1, Math.ceil(Math.max(0, totalRows) / pageSize)),
  );
  const page = Math.min(Math.max(1, requestedPage), totalPages);
  return { page, totalPages, offset: (page - 1) * pageSize };
}

export function buildPagerHref(
  basePath: string,
  params: Record<string, string | undefined>,
  pageParam: string,
  targetPage: number,
): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value) search.set(key, value);
  }
  if (targetPage > 1) search.set(pageParam, String(targetPage));
  else search.delete(pageParam);
  const query = search.toString();
  return query ? `${basePath}?${query}` : basePath;
}

export function buildPrintQueryHref(
  basePath: string,
  params: Record<string, string | undefined>,
  overrides: Record<string, string | undefined>,
  resetBothPages = false,
): string {
  const merged = { ...params, ...overrides };
  if (resetBothPages) {
    merged.page = undefined;
    merged.batchPage = undefined;
  }
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(merged)) {
    if (value) search.set(key, value);
  }
  const query = search.toString();
  return query ? `${basePath}?${query}` : basePath;
}
