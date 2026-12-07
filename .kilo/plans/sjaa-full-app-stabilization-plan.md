# SJAA Student ID System — Full-Application Stabilization Plan (Revised)

> **MODE: PLAN ONLY.** This document is a plan for a later Act Mode session. No application source, test, configuration, migration, database, commit, or branch may be changed while this plan is being written or reviewed. The only file this plan itself may update is this file.

## 0. Repository Preflight

**Verified state (actual, 2026-12-08):**
- Local branch: `feature-adjustments` (tracks `origin/feature-adjustments`)
- Local HEAD: `ab0136d273a5bed1cdb1263c11c5b5f6cb7f39ed` (`fix(qr): resolve responsive layout issues and standardize Manila timezone handling`)
- Remote `origin/feature-adjustments`: matches local HEAD (no divergence)
- Stable branch `main`: `df80fac27c72f204699a567b69fc7fe5a339e6d6` (untouched, never checked out in this session)
- Working tree: clean; no uncommitted changes at plan write time
- Previous baseline `f639af0` is now superseded by `ab0136d`; all references to `f639af0` as current are removed

**Protections (maintain throughout):**
- Do not switch to `main`, reset, clean, stash, or discard user work.
- Do not commit or push.
- Do not modify `main`.
- All changes target `feature-adjustments` only.

## 1. Confirmed Source Findings vs. Hypotheses Requiring Reproduction

### Implemented at ab0136d (pending live verification)

| # | Finding | File | Status |
|---|---------|------|--------|
| QR-1 | `renderNowMs` server-generated prop passed into `QrManager`; used for token status and `todayIso()` | `src/app/admin/(shell)/qr/page.tsx`, `qr-manager.tsx` | Implemented, pending expiry-boundary test |
| QR-2 | `todayIso()` uses `Intl.DateTimeFormat(...).formatToParts()` with `Asia/Manila` | `qr-manager.tsx` | Implemented, pending hydration test |
| QR-3 | `formatTokenDate()` formats date and time with `Asia/Manila` | `qr-manager.tsx` | Implemented, keep as-is |
| QR-4 | Generate QR submit button has page-specific `qr-generate-btn` class | `qr-manager.tsx` | Implemented, pending responsive test |
| QR-5 | `.qr-generate-btn` scoped wrapping behavior; 761–1024px table rule separated from <=760px mobile rule | `globals.css` | Implemented, pending responsive test |
| FE-1 | Dashboard CTA label/style changed to `Generate QR` / `btn btn-gold btn-sm` | dashboard | Implemented, pending browser regression |
| FE-2 | Validation term start/end controls changed to shared `DateTimePicker` in `mode="date"` | `validation-manager.tsx` | Implemented, pending browser regression |
| FE-3 | `createTerm()` still checks both dates present and end not before start; API independently validates | `validation-manager.tsx`, API | Implemented, pending test |
| FE-4 | Global Search result panel uses `w-full` without previous wider minimum widths | search component | Implemented, pending responsive test |
| FE-5 | Layout-density experiment reverted; preserve current density options | `display-preferences.tsx`, `preferences.ts`, `globals.css` | Implemented, no further change |
| TI-1 | Playwright test discovery isolation (e2e directory) | `playwright.config.ts` | Implemented, verify list |

### Hypotheses / issues requiring reproduction (do NOT claim root cause)

- **A-visual:** `Generate Application QR` button overflow/clipping shown in user screenshot. Selector mismatch confirmed previously; exact visual root cause requires live reproduction.
- **B-visual:** Intermediate viewports (360–760px) horizontal overflow on `/admin/qr`. Cascade reversal confirmed previously; whether sole cause requires measuring parent layout.
- **C-visual:** Token expiring between server and client render can produce different initial status label via `statusOf()` using `renderNowMs`. Needs expiry-boundary reproduction.
- **Hydration warning:** `data-new-gr-c-s-check-loaded`-style attribute suggests browser extension injection; must reproduce in clean browser.
- **todayIso() boundary:** Whether min date must refresh at Manila midnight for a long-open page is undecided; needs product decision.

## 2. Remaining Issue A — Playwright Authentication (BLOCKED until resolved)

**Confirmed at ab0136d:**
- `/admin/visual-regression` calls `getAdminContext()` and redirects unauthenticated to `/admin/login`.
- `tests/e2e/visual-regression.spec.ts` navigates directly with no login, `storageState`, or auth fixture.
- Route guard must remain enabled. Do not bypass or weaken production authentication.

**Safe solution plan:**
1. Inspect real login route, password verification, session creation, cookie settings, CSRF behavior, admin table schema, existing auth test helpers.
2. Inspect existing test administrator provisioning patterns.
3. Plan a test-only administrator provisioned exclusively in an isolated `_test` database, using synthetic credentials generated for the test run or a documented local test fixture.
4. Authenticate through the real login/session flow wherever possible; provide Playwright a valid test-only authenticated context or storage state.
5. Never use real admin credentials, production credentials, real student records, or a hardcoded bypass.
6. Never commit plaintext passwords, session cookies, tokens, or generated secrets.
7. If safe provisioning is unsupported, identify the exact missing prerequisite and mark authenticated browser QA as BLOCKED.

**Test admin lifecycle:**
- Provisioned only in `_test` DB; scoped to test DB URL validated by `scripts/validate-test-url.mjs`.
- Created via explicit bootstrap step (reuse `scripts/test-db-bootstrap.mjs` pattern); cleaned up after run (only if DB name confirmed `_test`).
- Credentials stored in environment variables or local uncommitted fixture; never committed.

## 3. Remaining Issue B — Browser-Test DB and Server Isolation

**Confirmed at ab0136d:**
- `playwright.config.ts` uses `webServer.command: "npm run dev:local"`.
- `dev:local` runs `next dev` (avoids `scripts/dev.mjs` migration/browser-launch/share-tunnel wrapper).
- Playwright config does not guarantee the Next.js process uses `TEST_DATABASE_URL`.
- `reuseExistingServer: !process.env.CI` allows attaching to an already-running server on port 3000 (may use ordinary dev DB).

**Safe runtime plan:**
1. Inspect `src/db` connection initialization and Next.js env-loading behavior.
2. Reuse existing test URL validation and bootstrap patterns; do not duplicate weaker validation.
3. Ensure the browser-test server itself receives the verified test DB URL as `DATABASE_URL` (and `TEST_DATABASE_URL` where required).
4. Never migrate or write to normal dev DB or production data.
5. Use a dedicated test port or explicit server ownership strategy; do not attach to arbitrary already-running server.
6. Do not terminate or overwrite a user's existing dev server. If dedicated port occupied, fail clearly.
7. Server starts no share tunnel, does not open browser, does not run migrations implicitly. Schema setup is explicit validated test-only bootstrap.
8. Cleanup safe and scoped. Never drop a DB unless URL passed validation and exact DB name confirmed `_test`.

## 4. Remaining Issue C — Visual Regression Artifact Accumulation

**Confirmed in `tests/e2e/visual-regression.spec.ts`:**
- Current tests save legacy front/back screenshots, document front/back screenshots, and front/back diff screenshots for each of 12 scenarios → up to 72 PNGs per successful run, plus report/trace files.
- `.gitignore` already ignores `/test-results/`, `/playwright-report/`, `/blob-report/`.

**Artifact handling plan:**
- Compare image buffers in memory for passing tests wherever practical.
- Successful scenarios do not persist six images each.
- Failure screenshots/diffs/traces retained temporarily only when useful.
- Final report records where failure artifacts are located.
- Disposable failure artifacts cleaned after review with explicit scope and confirmation; never delete user files or source fixtures.
- Generated reports remain ignored and never committed.
- Keep `tests/`, test source files, Playwright config, `.kilo/`, `.kilocode/`, `AGENTS.md`.

Do not remove existing diagnostics during Plan Mode.

## 5. Remaining Issue D — Shared DateTimePicker Timezone and Date-Only Semantics

**Confirmed in `src/components/date-time-picker.tsx`:**
- `todayParts()` uses `new Date()` and local `getFullYear()`, `getMonth()`, `getDate()`, `getHours()`, `getMinutes()`.
- Initial `view` state uses `todayParts()` when no value selected.
- Rendering computes `const today = todayParts()`.
- `toggle()`, `setTime()`, `applyPreset()` derive from browser local clock/timezone.
- `applyPreset()` uses local `new Date()` plus `setDate()`.

**Consumers (all must be tested):**
- `src/app/admin/(shell)/validation/validation-manager.tsx` — term start/end dates (date-only business values)
- `src/app/admin/(shell)/qr/qr-manager.tsx` — token expiry (date-time, Manila business value)
- `src/components/date-time-picker.tsx` itself via `DateRangeFields` — date filters

**Audit plan:**
1. Classify each usage as calendar date, date-time instant, or date-only business value.
2. Establish canonical business timezone. Application has Manila-specific formatting and school operations; verify whether picker should consistently use `Asia/Manila`.
3. Avoid parsing localized date strings back into `Date` objects.
4. Ensure first server render and initial browser hydration use the same calendar date/month/day state. Consider passing stable initial calendar date/clock from Server Component, or deterministic timezone utility.
5. Date-only values remain date-only (YYYY-MM-DD), not shifted by UTC conversion.
6. Date-time values preserve intended wall-clock meaning and timezone semantics; do not silently convert Manila date/time into different instant.
7. Presets (`Today`, `+7 days`, `+30 days`) use agreed business timezone and correct calendar arithmetic.
8. Test around midnight in Manila and under at least UTC and Asia/Manila host timezones.
9. Verify min/max constraints, required validation, keyboard behavior, popover placement, controlled form state.
10. Because shared component, test every usage; no unrelated behavior changes.

If product semantics for a consumer are unclear, identify ambiguity in plan rather than choosing arbitrary conversion.

## 6. Remaining Issue E — QR Token Status/Min-Date Lifecycle

`renderNowMs` prop makes initial server/client render deterministic. However, displayed token status and minimum expiry date are based on page render time. If page remains open across token expiry or Manila midnight, display/min date may become stale.

**Plan and test explicit behavior:**
- Server must continue to enforce token expiry; client status is presentation only.
- Decide whether status badge should update after hydration while keeping initial server/client markup identical.
- Decide whether minimum expiry date should refresh when Manila midnight passes on long-open page.
- Avoid arbitrary intervals unless required. If timer used, schedule next meaningful boundary and clean it up.
- Test tokens expiring immediately before/at/after reference time and on a page that remains open.

Do not change current behavior without documenting user-facing decision and server authority.

## 7. Remaining Issue F — Actual Application and API Audit

Preserve distinction between source inspection, automated unit/integration testing, live browser interaction testing, and live API behavior/security testing. Do not mark route/endpoint PASS because source file was read or returned HTTP 200 once.

### Page routes (18) — evidence-based statuses

| Route | File | Source | Auto Tests | Live Browser/API | Security |
|---|---|---|---|---|---|
| `/` | `src/app/route.ts` (landing) | TO AUDIT | TO AUDIT | NOT TESTED | NOT TESTED |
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
| `/admin/qr` | `src/app/admin/(shell)/qr/page.tsx` | CONFIRMED (QR-1..QR-5) | TO AUDIT | NOT TESTED | NOT TESTED |
| `/admin/notifications` | `src/app/admin/(shell)/notifications/page.tsx` | TO AUDIT | TO AUDIT | NOT TESTED | NOT TESTED |
| `/admin/audit` | `src/app/admin/(shell)/audit/page.tsx` | TO AUDIT | TO AUDIT | NOT TESTED | NOT TESTED |
| `/admin/profile` | `src/app/admin/(shell)/profile/page.tsx` | TO AUDIT | TO AUDIT | NOT TESTED | NOT TESTED |
| `/admin/template` | `src/app/admin/(shell)/template/page.tsx` | TO AUDIT | TO AUDIT | NOT TESTED | NOT TESTED |
| `/admin/visual-regression` | `src/app/admin/visual-regression/page.tsx` | CONFIRMED (auth guard) | TO AUDIT | BLOCKED (no auth) | TO AUDIT |

### API routes (re-enumerate at Act Mode start)

Do not hardcode historical count if route tree changed. For each endpoint inspect supported methods, auth/authz, CSRF where applicable, request validation, rate limiting, ownership checks, response shape, DB side effects, failure paths. Build safe tests with synthetic data and `_test` DB only.

### Browser interaction evidence

For each accessible page/feature, test actual interactions, not just route loading:
- Buttons and links navigate or perform promised action.
- Forms handle required fields, invalid input, success, server error, duplicate submission.
- Tabs, sorting, filtering, pagination, search operate correctly.
- Dialogs open, close, confirm, cancel, preserve state.
- File inputs validate and upload safely.
- Date pickers select, clear, constrain, submit correct values.
- Loading, empty, error, success states render correctly.
- No uncaught page exceptions, hydration failures, unexpected failed requests in clean browser.
- Responsive layout works with both expanded and collapsed sidebar where applicable.

Use synthetic test records and safe test addresses. Do not email real students or alter actual school records.

### Evidence rules (no status inflation)

- A source file being read is NOT a PASS for its page/endpoint.
- HTTP 200 is NOT proof that a page's controls work.
- An API returning an expected status for one request is NOT proof of full validation/authorization behavior.
- Use PASS, FAIL, BLOCKED, NOT TESTED statuses; no phase complete without evidence.

## 8. Implementation Phases and Dependencies

- **Phase 0:** Read-only preflight; verify current branch/worktree.
- **Phase 1:** Reproduce QR overflow and hydration in clean browser; inspect Playwright/auth/test-server blockers. No source edits before findings documented.
- **Phase 2:** Implement scoped QR responsive and deterministic date/time corrections with focused tests.
- **Phase 3:** Make Playwright/test DB/auth infrastructure safe and reliable; control artifact retention.
- **Phase 4:** Authenticated page-by-page and API-by-API functional/security audit using synthetic test data; fix discovered P0/P1/P2/P3 issues in bounded batches.
- **Phase 5:** Full regression verification including `npm run typecheck`, `npm run lint`, `npm run build` (safe environment, no normal dev/prod DB writes), unit/integration tests, Playwright e2e against isolated test DB; update checkpoint/route/API matrices.

**Dependencies:** Phase 3 (auth/DB/server) must be complete before Phase 4 browser/API audit. Phase 1 findings gate Phase 2 QR fixes.

## 9. Safeguards

- `main` stays untouched and is the stable client branch.
- All future implementation targets `feature-adjustments` only.
- No commits or pushes without user's explicit instruction.
- No destructive DB operations against non-test databases.
- No real student/admin credentials in tests or committed files.
- Do not weaken authentication, authorization, CSRF, validation, rate limits, or audit logging to make tests pass.
- Keep legacy ID-card renderer active for normal preview and printing. Do not activate new document renderer as part of stabilization.
- Do not begin ID Template Designer v2 work (version history, visual editor, import/export) in this task.
- Keep test source and agent configuration files. Only generated artifacts may be cleaned later, after review.

## 10. Exact Files Likely to Change in Future Act Mode

- `src/app/admin/(shell)/qr/qr-manager.tsx` (status/min-date boundary handling, expiry decision)
- `src/app/globals.css` (QR-form button selector; 760/1024 cascade resolution; no global `.btn` change)
- `src/components/date-time-picker.tsx` (timezone/date-only semantics, all consumers)
- `src/app/admin/(shell)/validation/validation-manager.tsx` (consumer of DateTimePicker)
- `playwright.config.ts` (Playwright-only testDir; dedicated non-migrating no-tunnel webServer; no reuse of arbitrary server)
- `tests/e2e/visual-regression.spec.ts` (authenticated fixture, test admin, isolated DB, failure-only artifacts)
- New test helper or reuse of `scripts/run-db-test.mjs` / `scripts/test-db-bootstrap.mjs` for browser-test DB bootstrap (verify before creating)
- New focused unit/integration tests for QR date/time, DateTimePicker, responsive behavior

## 11. Checkpoint (Plan-Only)

- Exact HEAD: `ab0136d273a5bed1cdb1263c11c5b5f6cb7f39ed`
- Branch: `feature-adjustments` (tracks `origin/feature-adjustments`, no divergence)
- Stable `main`: `df80fac27c72f204699a567b69fc7fe5a339e6d6` (untouched)
- Working tree: clean at plan write time
- Plan-only change: `.kilo/plans/sjaa-full-app-stabilization-plan.md` only
- Next Act Mode action: Phase 0 read-only preflight, then Phase 1 reproduction

## 12. Plan Acceptance Criteria

The revised plan is acceptable only if it:
- Provides a concrete, safe route to authenticated Playwright execution without weakening real auth.
- Provides a concrete, safe route to an isolated browser-test DB and a dedicated server that cannot reuse a normal dev server accidentally.
- Defines failure-only or otherwise controlled artifact retention.
- Covers the shared DateTimePicker timezone semantics and all its consumers.
- Defines QR expiry/min-date update behavior without creating hydration mismatch.
- Keeps the entire route/API audit evidence-based and achievable in bounded phases.
- Preserves all branch, database, student-data, print, and test-source safeguards.
- Does not claim the stabilization task is already complete.

---

**Confirmation:** No application source files, tests, configuration files, databases, commits, or remote branches were changed in producing this plan. The only file modified is `.kilo/plans/sjaa-full-app-stabilization-plan.md`.
