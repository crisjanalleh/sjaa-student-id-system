# SJAA Student ID System — Full-Application Stabilization Plan (Revised)

> **MODE: PLAN ONLY.** This document is a plan for a later Act Mode session. No application source, test, configuration, migration, database, commit, or branch may be changed while this plan is being written or reviewed. The only file this plan itself may update is this file.

## 0. Repository Preflight

**Verified state (current, not assumed):**
- Local branch: `feature-adjustments` (tracks `origin/feature-adjustments`)
- Local HEAD: `f639af0` (`#2 feat(visual-regression): add Playwright visual regression testing with 13 scenarios`)
- Remote `origin/feature-adjustments`: matches local HEAD (no ahead/behind divergence shown by `git status --branch`)
- Stable branch `main`: `df80fac27c72f204699a567b69fc7fe5a339e6d6` (untouched, never checked out in this session)
- Working tree: clean; `git stash list` empty
- Last verified remote baseline: `f639af032c63cbea028bbca8f98930e1afb1e727` == local HEAD

**Preflight checks to repeat at the start of Act Mode (read-only):**
1. `git status --branch --short` — confirm branch `feature-adjustments`, clean tree, no stash, HEAD matches `origin/feature-adjustments`.
2. `git log --oneline -3` — confirm HEAD is `f639af0` or a documented descendant; if newer, record actual HEAD and use it as baseline.
3. Confirm `main` has not been touched and will not be switched to, reset, or merged into.
4. Record any pre-existing uncommitted user changes and preserve them; make no source edits until findings are documented.

**Protections (maintain throughout):**
- Do not switch to `main`, reset, clean, stash, or discard user work.
- Do not commit or push.
- Do not modify `main`.
- All changes target `feature-adjustments` only.

## 1. Confirmed Source Findings vs. Hypotheses Requiring Reproduction

### Source-confirmed facts (verified at HEAD f639af0, files unchanged since)

| # | Finding | File:lines | Nature |
|---|---------|------------|--------|
| A1 | `Generate Application QR` submit button rendered inside New Access Token form, class `btn btn-gold w-full`, `disabled={busy === "create"}` | `src/app/admin/(shell)/qr/qr-manager.tsx:477` | Selector fact |
| A2 | Button is outside `.qr-token-table`; globals.css responsive rule `.qr-token-table .btn { white-space: normal; }` cannot reach it | `src/app/globals.css:1589`, `qr-manager.tsx:414-481` | Selector mismatch fact |
| A3 | `.qr-token-table .qr-token-manage { min-width: 175px; }` | `globals.css:1473` | CSS fact |
| B1 | `@media (max-width: 760px)` sets `.qr-token-table .qr-token-manage { min-width: 0; }` | `globals.css:1575-1580` | CSS fact |
| B2 | Later `@media (max-width: 1024px)` sets same selector to `min-width: 120px` | `globals.css:1587-1591` | CSS fact |
| B3 | Equal specificity, later rule wins at ≤760px → reverses the mobile reset | CSS cascade | Cascade fact |
| C | `const RENDER_NOW_MS = Date.now();` module-scoped; `nowMs()` returns it | `qr-manager.tsx:110-111` | Hydration fact |
| D | `todayIso()` parses `new Date().toLocaleString(...)` back through `new Date(string)` | `qr-manager.tsx:113-116` | Fragile-conversion fact |
| E | `formatTokenDate()` passes `timeZone: "Asia/Manila"` to both `toLocaleDateString` and `toLocaleTimeString` | `qr-manager.tsx:118-124` | Already-correct fact |
| F | Server page computes `const year = new Date().toLocaleString("en-US", { timeZone: "Asia/Manila", year: "numeric" })` and passes `year={year}` to `AdminShell`, which renders `{year}` | `layout.tsx:25`, `admin-shell.tsx:93,504` | Already-correct fact |
| G | Playwright `testDir: "./tests"` shared with `node:test` unit suites | `playwright.config.ts:4` | Test-infra fact |
| H | `/admin/visual-regression` calls `getAdminContext()` and redirects unauthenticated to `/admin/login`; Playwright test navigates there with no login/`storageState`/auth fixture | `visual-regression/page.tsx:7-9`, `tests/visual-regression.test.ts:59` | Auth-gap fact |
| I | `webServer.command: "npm run dev"` → `scripts/dev.mjs` runs migrations, opens login page in browser, warms student routes, starts public share tunnel | `playwright.config.ts:24`, `package.json:5`, `scripts/dev.mjs:6-84` | Unsuitable-server fact |
| J | `.gitignore` already ignores `/test-results/`, `/playwright-report/`, `/blob-report/` | `.gitignore:29-32` | Artifact-handling fact |

### Hypotheses / issues requiring browser reproduction (do NOT claim root cause)

- **A-visual:** `Generate Application QR` button overflow/clipping shown in user screenshot. Selector mismatch (A1/A2) is confirmed, but the exact visual root cause and best layout correction require live reproduction and computed-layout inspection. Do not claim `white-space: normal` alone fixes it.
- **B-visual:** Intermediate viewports (360–760px) horizontal overflow on `/admin/qr`. Cascade reversal (B3) is confirmed, but whether it is the sole cause requires measuring parent `lg:grid-cols-12` layout, sidebar expanded/collapsed widths, `.admin-main` width, table fixed column percentages (17/12/18/8/19/26%), `.table-scroll` behavior, and button intrinsic width.
- **C-visual:** Token expiring between server and client render can produce a different initial status label via `statusOf()` using `nowMs()`. Harmless normally; needs expiry-boundary reproduction to confirm user-visible impact.
- **Hydration warning:** `data-new-gr-c-s-check-loaded`-style attribute suggests browser extension injection; must reproduce in a clean browser (extensions disabled) before attributing to app code.
- **todayIso() boundary:** Whether the min date must refresh at Manila midnight for a long-open page is undecided; needs product decision, not code assumption.

## 2. Reproduction (Act Mode Phase 1 — no source edits before findings documented)

1. Clean-browser hydration check on `/admin/qr` and `/admin` with extensions disabled; confirm whether any hydration warning is app-generated or extension-injected.
2. `/admin/qr` viewport/sidebar matrix (both expanded and collapsed admin sidebar where applicable):
   - 360 × 800, 390 × 844, 550 × 484, 760 × 900, 768 × 900, 900 × 900, 1024 × 900, 1280 × 800, 1366 × 768, 1440 × 900
3. For each viewport: document overflow, card/container overflow, form button dimensions, table scroll width, action column, sorting links, token status/health details, action dropdowns. Use computed dimensions and screenshots; do not guess breakpoints from viewport alone.
4. Inspect Playwright/auth/test-server blockers: confirm `npm run dev` behavior (migrations, browser launch, tunnel), confirm visual-regression test cannot authenticate as written.
5. Document all findings with screenshots/computed values before any source edit.

## 3. QR / Date Fixes (Act Mode Phase 2)

**QR (scoped, no global `.btn` change):**
1. Add a QR-form-specific selector/class for the `Generate Application QR` button (e.g., a class on the form's submit button) and apply a scoped fix (wrapping/sizing) determined by Phase 1 measurements. Do not change the global `.btn { white-space: nowrap; }` rule.
2. Resolve the `@media (max-width: 760px)` vs `@media (max-width: 1024px)` cascade for `.qr-token-table .qr-token-manage` deliberately — e.g., separate intermediate and mobile ranges or correct rule ordering — after measuring actual available widths. Do not assume this rule is the only overflow cause.
3. Container-aware layout check: account for `.admin-main` width, sidebar expanded (288px) / collapsed (76px), `lg:grid-cols-12` (col-span-3 form / col-span-9 table), `<col>` fixed percentages, and `.table-scroll` behavior.

**Date/time (deterministic, hydration-safe):**
1. Replace module-scoped `RENDER_NOW_MS` with a deterministic initial render timestamp, preferably calculated in the server page and passed to `QrManager` as a serializable prop.
2. If status must keep updating while the page is open, define a post-hydration update strategy that cannot change server/client initial markup. Avoid arbitrary polling unless expiry UX requires it; document chosen behavior; test expiry-boundary cases.
3. Replace fragile `todayIso()` locale-string parse with one of:
   - Server Component passes initial Manila calendar date as stable `YYYY-MM-DD` prop (preferred for hydration consistency); or
   - `Intl.DateTimeFormat(...).formatToParts()` with `timeZone: "Asia/Manila"` to build the ISO date without parsing a localized string.
4. Decide whether min date refreshes at Manila midnight for long-open pages; test date boundary independent of host timezone.
5. Preserve correct Manila `formatTokenDate()` (no redundant rewrite); add targeted tests proving same instant → same Manila date/time regardless of host timezone, if test architecture permits.
6. Preserve server-computed footer year approach (layout.tsx → `AdminShell` `year` prop); add test only if practical and useful.

## 4. Test Infrastructure (Act Mode Phase 3)

**Playwright discovery isolation:**
1. Separate Node test files from Playwright test discovery. Current `testDir: "./tests"` mixes `node:test` unit suites with Playwright's `visual-regression.test.ts`.
2. Preferred: dedicated e2e directory (e.g., `tests/e2e/`) with explicit `testMatch`, or another explicit Playwright-only glob. Do not move or rewrite existing unit-test files unnecessarily.
3. Verify resulting Playwright discovery list before running.

**Authenticated browser testing (safe, no production data):**
1. Inspect existing login and test DB bootstrap patterns (`scripts/test-db-bootstrap.mjs`, `scripts/run-db-test.mjs`, `tests/validate-test-url.test.mjs`, `scripts/validate-test-url.mjs`).
2. Use an isolated test database whose name ends in `_test`; validate `TEST_DATABASE_URL` before any test setup via `validate-test-url.mjs`.
3. Create a synthetic administrator account/session with test-only credentials. Exercise the real login/auth path wherever possible.
4. Never weaken production auth, hardcode a bypass, use client/production admin credentials, or use real student records.
5. If a test admin cannot be safely provisioned, mark the browser test BLOCKED and list the exact minimum local test-only setup required.

**Playwright test server:**
1. Dedicated non-migrating, no-tunnel local browser-test server. Use existing `dev:local` (`next dev`) or an explicitly designed test command only after verifying its environment.
2. Isolated `_test` database; validate DB URL before setup. Never point browser tests at normal local DB, production data, or public tunnel. No destructive schema operations against non-test databases.
3. `webServer` must not run migrations, open a browser, warm routes, or start a tunnel.

**Artifact handling:**
1. Do not stage or commit generated artifacts (screenshots, traces, HTML reports). Already ignored per `.gitignore`.
2. Inspect failure screenshots/traces when needed; remove disposable generated images/reports after diagnosis if not needed for local debugging.
3. Keep `tests/` source files, `.kilo/`, `.kilocode/`, `AGENTS.md`, and reusable test configuration. Do not delete test infrastructure merely to keep the repo clean.

## 5. Full Application Audit (Act Mode Phase 4)

**Route inventory (from current `src/app` tree, including dynamic segments).**

Page routes (18):

| Route | File | Source | Auto Tests | Live Browser/API | Security |
|---|---|---|---|---|---|
| `/` | `src/app/route.ts` | TO AUDIT | TO AUDIT | NOT TESTED | NOT TESTED |
| `/apply` | `src/app/apply/page.tsx` | TO AUDIT | TO AUDIT | NOT TESTED | NOT TESTED |
| `/apply/[token]` | `src/app/apply/[token]/route.ts` | TO AUDIT | TO AUDIT | NOT TESTED | NOT TESTED |
| `/acknowledge` | `src/app/acknowledge/page.tsx` | TO AUDIT | TO AUDIT | NOT TESTED | NOT TESTED |
| `/setup` | `src/app/setup/page.tsx` | TO AUDIT | TO AUDIT | NOT TESTED | NOT TESTED |
| `/admin/login` | `src/app/admin/login/page.tsx` | TO AUDIT | TO AUDIT | NOT TESTED | NOT TESTED |
| `/admin` (dashboard) | `src/app/admin/(shell)/page.tsx` | TO AUDIT | TO AUDIT | NOT TESTED | NOT TESTED |
| `/admin/applications` | `src/app/admin/(shell)/applications/page.tsx` | TO AUDIT | TO AUDIT | NOT TESTED | NOT TESTED |
| `/admin/applications/[id]` | `src/app/admin/(shell)/applications/[id]/page.tsx` | TO AUDIT | TO AUDIT | NOT TESTED | NOT TESTED |
| `/admin/validation` | `src/app/admin/(shell)/validation/page.tsx` | TO AUDIT | TO AUDIT | NOT TESTED | NOT TESTED |
| `/admin/print` | `src/app/admin/(shell)/print/page.tsx` | TO AUDIT | TO AUDIT | NOT TESTED | NOT TESTED |
| `/admin/print/[id]` | `src/app/admin/(print)/print/[id]/page.tsx` | TO AUDIT | TO AUDIT | NOT TESTED | NOT TESTED |
| `/admin/qr` | `src/app/admin/(shell)/qr/page.tsx` | CONFIRMED (A, B, C, D) | TO AUDIT | NOT TESTED | NOT TESTED |
| `/admin/notifications` | `src/app/admin/(shell)/notifications/page.tsx` | TO AUDIT | TO AUDIT | NOT TESTED | NOT TESTED |
| `/admin/audit` | `src/app/admin/(shell)/audit/page.tsx` | TO AUDIT | TO AUDIT | NOT TESTED | NOT TESTED |
| `/admin/profile` | `src/app/admin/(shell)/profile/page.tsx` | TO AUDIT | TO AUDIT | NOT TESTED | NOT TESTED |
| `/admin/template` | `src/app/admin/(shell)/template/page.tsx` | TO AUDIT | TO AUDIT | NOT TESTED | NOT TESTED |
| `/admin/visual-regression` | `src/app/admin/visual-regression/page.tsx` | CONFIRMED (H: auth guard) | TO AUDIT | BLOCKED (no auth) | TO AUDIT |

API routes (30 route.ts files under `src/app/api/`):

| # | Route | File | Methods | Source | Auto Tests | Live | Security |
|---|---|---|---|---|---|---|---|
| 1 | `/api/setup` | `src/app/api/setup/route.ts` | TO AUDIT | TO AUDIT | TO AUDIT | NOT TESTED | NOT TESTED |
| 2 | `/api/apply` | `src/app/api/apply/route.ts` | TO AUDIT | TO AUDIT | TO AUDIT | NOT TESTED | NOT TESTED |
| 3 | `/api/apply/keepalive` | `src/app/api/apply/keepalive/route.ts` | TO AUDIT | TO AUDIT | TO AUDIT | NOT TESTED | NOT TESTED |
| 4 | `/api/admin/validation` | `src/app/api/admin/validation/route.ts` | TO AUDIT | TO AUDIT | TO AUDIT | NOT TESTED | NOT TESTED |
| 5 | `/api/health` | `src/app/api/health/route.ts` | TO AUDIT | TO AUDIT | TO AUDIT | NOT TESTED | NOT TESTED |
| 6 | `/api/notifications/acknowledge` | `src/app/api/notifications/acknowledge/route.ts` | TO AUDIT | TO AUDIT | TO AUDIT | NOT TESTED | NOT TESTED |
| 7 | `/api/admin/validation/export` | `src/app/api/admin/validation/export/route.ts` | TO AUDIT | TO AUDIT | TO AUDIT | NOT TESTED | NOT TESTED |
| 8 | `/api/admin/search` | `src/app/api/admin/search/route.ts` | TO AUDIT | TO AUDIT | TO AUDIT | NOT TESTED | NOT TESTED |
| 9 | `/api/admin/print-progress` | `src/app/api/admin/print-progress/route.ts` | TO AUDIT | TO AUDIT | TO AUDIT | NOT TESTED | NOT TESTED |
| 10 | `/api/admin/unread` | `src/app/api/admin/unread/route.ts` | TO AUDIT | TO AUDIT | TO AUDIT | NOT TESTED | NOT TESTED |
| 11 | `/api/admin/profile` | `src/app/api/admin/profile/route.ts` | TO AUDIT | TO AUDIT | TO AUDIT | NOT TESTED | NOT TESTED |
| 12 | `/api/admin/notifications/[id]/retry` | `src/app/api/admin/notifications/[id]/retry/route.ts` | TO AUDIT | TO AUDIT | TO AUDIT | NOT TESTED | NOT TESTED |
| 13 | `/api/admin/notifications/sync` | `src/app/api/admin/notifications/sync/route.ts` | TO AUDIT | TO AUDIT | TO AUDIT | NOT TESTED | NOT TESTED |
| 14 | `/api/admin/batches` | `src/app/api/admin/batches/route.ts` | TO AUDIT | TO AUDIT | TO AUDIT | NOT TESTED | NOT TESTED |
| 15 | `/api/admin/logout` | `src/app/api/admin/logout/route.ts` | TO AUDIT | TO AUDIT | TO AUDIT | NOT TESTED | NOT TESTED |
| 16 | `/api/admin/tokens` | `src/app/api/admin/tokens/route.ts` | TO AUDIT | TO AUDIT | TO AUDIT | NOT TESTED | NOT TESTED |
| 17 | `/api/admin/tokens/[id]` | `src/app/api/admin/tokens/[id]/route.ts` | TO AUDIT | TO AUDIT | TO AUDIT | NOT TESTED | NOT TESTED |
| 18 | `/api/admin/template` | `src/app/api/admin/template/route.ts` | TO AUDIT | TO AUDIT | TO AUDIT | NOT TESTED | NOT TESTED |
| 19 | `/api/admin/tokens/health` | `src/app/api/admin/tokens/health/route.ts` | TO AUDIT | TO AUDIT | TO AUDIT | NOT TESTED | NOT TESTED |
| 20 | `/api/admin/academic-terms` | `src/app/api/admin/academic-terms/route.ts` | TO AUDIT | TO AUDIT | TO AUDIT | NOT TESTED | NOT TESTED |
| 21 | `/api/admin/tokens/[id]/reveal` | `src/app/api/admin/tokens/[id]/reveal/route.ts` | TO AUDIT | TO AUDIT | TO AUDIT | NOT TESTED | NOT TESTED |
| 22 | `/api/admin/batches/[id]/printed` | `src/app/api/admin/batches/[id]/printed/route.ts` | TO AUDIT | TO AUDIT | TO AUDIT | NOT TESTED | NOT TESTED |
| 23 | `/api/admin/applications/[id]` | `src/app/api/admin/applications/[id]/route.ts` | TO AUDIT | TO AUDIT | TO AUDIT | NOT TESTED | NOT TESTED |
| 24 | `/api/admin/academic-terms/[id]` | `src/app/api/admin/academic-terms/[id]/route.ts` | TO AUDIT | TO AUDIT | TO AUDIT | NOT TESTED | NOT TESTED |
| 25 | `/api/admin/login` | `src/app/api/admin/login/route.ts` | TO AUDIT | TO AUDIT | TO AUDIT | NOT TESTED | NOT TESTED |
| 26 | `/api/admin/applications/[id]/transition` | `src/app/api/admin/applications/[id]/transition/route.ts` | TO AUDIT | TO AUDIT | TO AUDIT | NOT TESTED | NOT TESTED |
| 27 | `/api/admin/tokens/[id]/regenerate` | `src/app/api/admin/tokens/[id]/regenerate/route.ts` | TO AUDIT | TO AUDIT | TO AUDIT | NOT TESTED | NOT TESTED |
| 28 | `/api/admin/applications/[id]/photo` | `src/app/api/admin/applications/[id]/photo/route.ts` | TO AUDIT | TO AUDIT | TO AUDIT | NOT TESTED | NOT TESTED |
| 29 | `/api/admin/template/assets/[key]` | `src/app/api/admin/template/assets/[key]/route.ts` | TO AUDIT | TO AUDIT | TO AUDIT | NOT TESTED | NOT TESTED |
| 30 | `/api/admin/template/assets` | `src/app/api/admin/template/assets/route.ts` | TO AUDIT | TO AUDIT | TO AUDIT | NOT TESTED | NOT TESTED |

**Evidence rules (no status inflation):**
- A source file being read is NOT a PASS for its page/endpoint.
- HTTP 200 is NOT proof that a page's controls work.
- An API returning an expected status for one request is NOT proof of full validation/authorization behavior.
- Do not claim all 28 endpoints passed simply because all route files were opened.
- Use PASS, FAIL, BLOCKED, NOT TESTED statuses; no phase complete without evidence.

**Live audit coverage (minimum):**
- Public entry, student application access, acknowledgement, setup, admin login.
- Admin dashboard and search.
- Applications queue, filters, sorting, pagination, application detail workflows.
- Semester validation, term operations, filters, edits, export.
- Batch Print, batch creation, progress, status actions, historical print rendering.
- QR token creation, expiry, copy/reveal, revoke, regenerate, downloads, sorting, health details, responsive behavior.
- Notifications, retry/acknowledgement.
- Audit Trail filtering and pagination.
- Administrator Profile save/upload flows.
- Existing ID Template settings and both card previews (preserve legacy renderer and historical print behavior).
- Visual regression route, protected from unauthorized access.
- Sidebar expand/collapse, mobile navigation, theme/density/font/accessibility preferences, sign out, dialogs, date pickers, file inputs, tables, links, shared controls.

**State verification per UI:** loading, empty, success, validation-error, server-error using synthetic records. Isolated `_test` data, safe test addresses. No real school records, no real student emails.

**API verification per endpoint:** method, authentication, authorization, CSRF, input validation, rate limiting, ownership constraints, database effects, response shape, failure behavior.

## 6. Fix and Regression Strategy

**Severity definitions:**
- P0: Data loss, privilege escalation, auth bypass, production outage.
- P1: Core workflow blocked, incorrect status/eligibility, major API failure.
- P2: Broken controls, responsive failure, runtime/hydration errors in clean browser.
- P3: Cosmetic, minor spacing, small a11y issue.

**Prioritization:** P0/P1 first, then P2/P3.

**Regression rules:**
- Every fix must include a focused regression test and rerun affected flows.
- Do not hide hydration warnings, disable auth, weaken CSRF, suppress errors globally, or lower test thresholds to get a green report.
- Preserve currently active legacy ID card renderer and historical print behavior.
- Do not start ID Template Designer v2 phases (version history, full editor, import/export) as part of this stabilization.

## 7. Final Verification (Act Mode Phase 5)

1. `npm run typecheck` and `npm run lint`.
2. Relevant unit/integration tests baseline (`tsx --test`).
3. Playwright e2e suite against isolated test DB and dedicated test server.
4. Clean-browser hydration check (extensions disabled).
5. Responsive matrix at all target viewports, both sidebar states.
6. Documented page/API report with PASS/FAIL/BLOCKED/NOT TESTED statuses.
7. Persistent checkpoint updated with exact HEAD, verified findings, completed checks, blockers, next action.

## 8. Persistent Checkpoint and Completion Criteria

- No phase may be marked complete without evidence.
- Checkpoint fields: exact HEAD, verified findings, completed checks, blockers, next action.
- Completion: all P0/P1/P2 defects resolved or documented BLOCKED with exact setup required; full route/API matrix populated with evidence; typecheck/lint/unit/Playwright green; clean-browser and responsive verification done; plan updated to reflect final state.

## 9. Exact Implementation Sequence

- **Phase 0:** Read-only preflight; verify current branch/worktree (this plan's Section 0).
- **Phase 1:** Reproduce QR overflow and hydration in clean browser; inspect Playwright/auth/test-server blockers. No source edits before findings documented.
- **Phase 2:** Implement scoped QR responsive and deterministic date/time corrections with focused tests.
- **Phase 3:** Make Playwright/test DB/auth infrastructure safe and reliable; preserve ignored artifacts only as local diagnostics.
- **Phase 4:** Authenticated page-by-page and API-by-API functional/security audit using synthetic test data; fix discovered P0/P1/P2/P3 issues in bounded batches.
- **Phase 5:** Full regression verification; update checkpoint/route/API matrices.

**Files proposed to change in a later Act Mode session:**
- `src/app/admin/(shell)/qr/qr-manager.tsx` (deterministic timestamp prop, `todayIso()` replacement, `statusOf()` boundary handling)
- `src/app/globals.css` (QR-form button selector; deliberate 760/1024 cascade resolution; no global `.btn` change)
- `playwright.config.ts` (Playwright-only `testDir`/`testMatch`; dedicated non-migrating no-tunnel `webServer`)
- `tests/visual-regression.test.ts` or new `tests/e2e/` file (authenticated fixture, test admin, isolated DB)
- New test helper or reuse of `scripts/run-db-test.mjs` / `scripts/test-db-bootstrap.mjs` for browser-test DB bootstrap (verify before creating)
- New focused unit/integration tests for QR date/time and responsive behavior

**Out of scope for this plan:** ID Template Designer v2 phases; PDF export; group/ungroup; custom font uploads; template import/export.

---

**Confirmation:** No application source files, tests, configuration files, databases, commits, or remote branches were changed in producing this plan. The only file modified is `.kilo/plans/sjaa-full-app-stabilization-plan.md`.
