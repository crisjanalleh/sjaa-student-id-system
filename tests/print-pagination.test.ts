import assert from "node:assert/strict";
import test from "node:test";
import { buildPagerHref, buildPrintQueryHref, clampPage, parsePositivePage } from "../src/lib/print-pagination";

test("batch pagination clamps requested page before calculating its query offset", () => {
  assert.deepEqual(clampPage(1, 12, 5), { page: 1, totalPages: 3, offset: 0 });
  assert.deepEqual(clampPage(3, 12, 5), { page: 3, totalPages: 3, offset: 10 });
  assert.deepEqual(clampPage(999, 12, 5), { page: 3, totalPages: 3, offset: 10 });
});

test("page parameters reject malformed, non-positive, and unsafe integers", () => {
  for (const raw of ["1abc", "2.2", "0", "-1", "9007199254740992"]) {
    assert.equal(parsePositivePage(raw), 1, raw);
  }
  assert.equal(parsePositivePage(undefined), 1);
  assert.equal(parsePositivePage("4"), 4);
});

test("empty batch history remains on page one with zero offset", () => {
  assert.deepEqual(clampPage(999, 0, 5), { page: 1, totalPages: 1, offset: 0 });
});

test("section pagers preserve the other page and relevant query parameters", () => {
  assert.equal(
    buildPagerHref("/admin/print", { page: "3", dateOrder: "oldest", sortBy: "cards", sortDir: "desc" }, "batchPage", 2),
    "/admin/print?page=3&dateOrder=oldest&sortBy=cards&sortDir=desc&batchPage=2",
  );
  assert.equal(
    buildPagerHref("/admin/print", { batchPage: "2", dateOrder: "oldest" }, "page", 4),
    "/admin/print?batchPage=2&dateOrder=oldest&page=4",
  );
  assert.equal(buildPagerHref("/admin/print", { batchPage: "2" }, "page", 1), "/admin/print?batchPage=2");
});

test("batch sorting resets batchPage while date-order changes reset both pages", () => {
  const current = { page: "3", batchPage: "4", dateOrder: "newest", sortBy: "cards", sortDir: "asc" };
  assert.equal(
    buildPrintQueryHref("/admin/print", current, { sortBy: "template", sortDir: "desc", batchPage: undefined }),
    "/admin/print?page=3&dateOrder=newest&sortBy=template&sortDir=desc",
  );
  assert.equal(
    buildPrintQueryHref("/admin/print", current, { dateOrder: "oldest", sortBy: undefined, sortDir: undefined }, true),
    "/admin/print?dateOrder=oldest",
  );
});
