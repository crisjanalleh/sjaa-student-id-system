# SJAA UI Modernization — Completion & Verification Plan

## 0. Audit result (read-only, completed)

- **Branch / status:** `main`, clean working tree, no staged/untracked/ignored changes relevant to source. Ignored only: `.env`, `.next/`, `node_modules/`, `storage/photos/*`, `next-env.d.ts`, `.kilo/`, `.kilocode/`, `.vscode/`, `.serena/`, `tsconfig.tsbuildinfo`.
- **HEAD:** `c2ff155386d79cf6644cdbbb85fe448b9bde7b50` — `style(ui): refresh design tokens, typography, and login`.
- **Upstream:** `origin/main` present; `git rev-list --left-right --count origin/main...HEAD` = `0 0` (fully in sync, 0 ahead / 0 behind).
- **No pre-existing user changes to preserve.** The remote baseline is the exact local state.
- **Stack:** Next.js `^16.4.3`, React `19.2.6`, Tailwind `4.1.17` (`@tailwindcss/postcss`), TypeScript `5.9.3`, `lucide-react ^1.50.0`, fonts via `@fontsource-variable/*` + `@fontsource/poppins`. Styling = one global `globals.css` (design tokens + component classes) + 3 CSS modules (login only) + Tailwind utilities inline.
- **Next.js docs** bundled at `node_modules/next/dist/docs/01-app/**` — implementation agent MUST read the relevant guide there before any framework-specific change (per AGENTS.md).

### Design-system architecture (as found)
- `src/app/globals.css` (~4258 lines) is the single source of truth: `:root` light tokens, `[data-theme="dark"]`, `html[data-theme="twilight"]`, `@media (prefers-color-scheme: dark) :root:not([data-theme])` (system), `html[data-contrast="high"]` (+ dark/twilight + system variants), `html[data-motion="reduce"]`, `html[data-bold="on"]`, `html[data-colorfilter=*]`, density (`data-density`), font scale (`data-font` + `zoom`), typeface (`data-typeface`), print overrides, and the isolated `.id-card` CR80 block.
- Preferences model: `src/lib/preferences.ts` (localStorage keys `sjaa-*`, boot script `PREFERENCES_BOOT_SCRIPT` in `layout.tsx`, `useSyncExternalStore`). Default theme already `light`. Theme switch uses View Transitions with `data-switching` freeze + `data-theme-anim` fallback.
- Preference UI: `src/components/display-preferences.tsx` (Appearance/Typography/Layout/Accessibility sections) + `theme-toggle.tsx` (Light/Twilight/Dark only; `system` reachable via reset/default model but not a button).
- Shell: `src/components/admin-shell.tsx` (sidebar, topbar, responsive drawer, workspace prefs, sign-out `Modal`, unread polling) + `(shell)/layout.tsx` (auth guard, avatar, unread) + `(print)/layout.tsx` (chromeless).
- Shared primitives: `list-card.tsx` (ListCard/FilterForm/FilterSubmit/ListLink/Pager soft-nav), `select-field.tsx` (custom listbox, portal), `status-badge.tsx`, `skeletons.tsx`, `modal/Modal.tsx` (portal, focus trap, scroll lock, stack), `date-time-picker.tsx`, `print-progress/*`, `id-card.tsx`, `live-sync.tsx`, `clickable-row.tsx`, `sort-icon.tsx`, `quick-tip.tsx`, `help-tip.tsx`, `manila-clock.tsx`, `sjaa-logo.tsx`.

### Confirmed known defects (still present)
1. **A — Dark/Twilight token gaps.** `--action-primary`, `--action-primary-hover`, `--selection-soft`, `--surface-subtle` are defined ONLY in `:root` (light). Dark, Twilight, system-dark, and high-contrast blocks never override them. Consumers: `.sb-link:hover` → `--surface-subtle`; `.sb-link[data-active]` → `--selection-soft` + `color: var(--academic-blue)`; `.tbl th` → `--surface-subtle`; `.btn-primary/.btn-navy/.btn-gold` → `--action-primary`; `.pref-segment/theme-selector/... [aria-checked]` → `--accent-fill`. In Dark/Twilight the sidebar active row renders light-blue text on a near-white `--selection-soft` background (unreadable); table headers and hovers use near-white `--surface-subtle`. **Fix all four tokens in every theme block, not just the sidebar.**
2. **B — Over-broad input selector.** `globals.css` ~L4146–4167: `input:not([type="checkbox"]):not([type="radio"]):not([type="file"])` (+ `:focus`) also matches `type="range"` (template-editor L368–462; apply-form L211), `type="search"` (global search, list search), `type="date"` (validation-manager L648/662/958). Range/date/search get unwanted border, background, radius and focus ring. **Restrict generic text styling to text-like types and add explicit range/search/date styling.**
3. **C — No modal exit transition + custom dialogs.** `Modal.tsx` returns `null` on close (enter-only `modal-in`). Custom dialogs `.modal-backdrop`/`.modal-panel` in `apply-form.tsx` (crop L168, take-photo L295, submitted L1078) and `signature-field.tsx` (L518) are conditionally rendered with no exit animation and no focus trap/scroll lock/restore. `.confirm-backdrop`/`.confirm-dialog` CSS is legacy/unused. **Add a shared exit transition and ensure hidden dialogs are non-focusable; do not regress focus trap, Esc, scroll lock, nesting, reduced-motion.**

### Route inventory (all present at baseline)
- Public: `/` (`app/route.ts`), `/setup`, `/apply` (+`/apply/[token]` route), `/acknowledge`, `/admin/login`.
- Admin shell: `/admin` (dashboard), `/admin/applications` + `/[id]`, `/admin/validation`, `/admin/print` + `/admin/print/[id]` (print group, chromeless), `/admin/template`, `/admin/qr`, `/admin/notifications`, `/admin/audit`, `/admin/profile`.
- Loading states: `app/loading.tsx`, `(shell)/loading.tsx`, and per-route `loading.tsx` (applications, applications/[id], validation via manager, print, print/[id], template, qr, notifications, audit, profile).
- All admin list pages already share a consistent "Breadcrumb + icon-chip page head + CountIndicator + ListCard + tbl + Pager" pattern and consume tokens. Dashboard already uses real data only (counts, insights, monthly buckets, recent apps, activity) with graceful per-section `SectionError`.

### Test / verification scripts (from package.json — do not guess)
`lint` = `eslint .`; `typecheck` = `next typegen && tsc --noEmit`; `build` = `next build`. Unit: `test:validation`, `test:migrations`, `test:print-pagination`, `test:print-review`, `test:print-progress-summary`, `test:crypto`, `test:client-ip`, `test:config`, `test:intake-gate`, `test:repair-student-records`, `test:db-bootstrap`, `test:db-url`, `test:migration-fixture-runner`. DB-backed (require isolated `*_test` DB): `test:validation-integration`, `test:rate-limit`, `test:batch-integration`, `test:print-progress-integration`, `test:template-singleton-integration`, `test:login-setup-fail-closed`, `test:migration-fixtures`. Local dev needs MySQL on 127.0.0.1:3306 (XAMPP); `npm run dev` runs migrations.
**New (this task):** `test:modal` = `tsx --test tests/modal-lifecycle.test.ts` — pure-logic unit tests for the extracted modal focus/stack/exit helpers (see Stage 7). No DOM/jsdom/testing-library dependency exists or will be added; DOM/a11y behavior is verified functionally.

---

## 1. Guardrails (apply to every stage)
- UI-only. Do NOT touch auth/permissions, eligibility/semester rules, submission/correction/acknowledgement logic, batch/print-progress/snapshot behavior, DB schema/migrations, ID-card dimensions/orientation/template output/print fidelity, APIs, or URL contracts.
- Keep `.id-card` CR80 rendering/printing isolated from admin styling.
- No new dependencies. No mock data in production paths. No route renames.
- Do NOT run `git add/commit/push/reset/clean`, deploy, or publish. Preserve the clean tree (only the plan file is written during planning).
- Read `node_modules/next/dist/docs/01-app/**` before framework-specific edits.
- Use semantic tokens; no hardcoded theme colors in components.

### Environment & credential safety (stage-wide, non-negotiable)
- The provided admin credentials (`admin_monmon` / `adminpassword`) are for LOCAL browser UI testing only. Use them solely to sign in to the intended local dev environment.
- STRICTLY PROHIBITED across all stages: changing/resetting the admin password; creating/deleting/modifying admin accounts; modifying authentication/authorization/session logic; changing DB credentials or app secrets; modifying production data or connecting to a production DB.
- Before any browser QA, VERIFY `DATABASE_URL` points to the intended LOCAL development database; record the host/db name (do not print secrets). If it does not, STOP and report.
- If authentication fails during QA, STOP; investigate and report the exact cause. Do NOT fix by changing admin credentials or auth data.
- All DB-backed tests use isolated databases ending in `_test` only.

## 2. File-level stages

### Implementation Step 0 — Baseline capture (MANDATORY, before ANY source edit; tree is clean at `c2ff155`)
- Confirm clean tree: `git status --short --branch` (must show only `## main...origin/main`, no changes). Do NOT reset, clean, or switch branches destructively to reproduce.
- Run the batch integration test against an isolated `_test` DB and RECORD the evidence bundle:
  - Exact command: `npm run test:batch-integration` (wraps `node scripts/run-batch-integration.mjs`).
  - Isolated database name actually used (must end in `_test`).
  - Server version: run `SELECT VERSION();` against the local MySQL/MariaDB (capture exact string).
  - COMPLETE, unmodified stdout+stderr (full stack, failing migration name, exit code).
- Save this bundle verbatim; it is the comparison baseline for Stage 7. Do not modify migrations/schema to make it pass.
- Only after Step 0 is recorded may source edits begin.

### Stage 1 — Design-system correction (globals.css + Modal.tsx + two student dialogs, lifecycle-only)
- `src/app/globals.css`:
  - Add `--action-primary`, `--action-primary-hover`, `--selection-soft`, `--surface-subtle` (and any other newly added token lacking overrides) to: `[data-theme="dark"]`, `html[data-theme="twilight"]`, `@media (prefers-color-scheme: dark) :root:not([data-theme])`, and both `html[data-contrast="high"]` blocks. Choose dark/twilight-appropriate values (dark accent fill + low-luminance selection/surface; high-contrast near-black/white + strong borders). Verify WCAG AA for nav active/hover, buttons, inputs, badges, tables, dialogs in all themes.
  - Replace the broad `input:not(...)` selectors (L~4146–4167) with an explicit text-like allowlist (`.inp`, `input[type=text|email|tel|url|password|number|search|date|time|datetime-local|month|week]`, `textarea`, `.select-trigger`, `.date-time-input`). Add dedicated `input[type=range]` styling (track/thumb, `accent-color`, no border/bg/focus-ring box-shadow), and explicit `type=search`/`type=date` rules. Do not change behavior.
- `src/components/modal/Modal.tsx` + `globals.css`:
  - Introduce a shared open/close transition (e.g. keep panel mounted through a short exit via local `visible` state or `data-state`), preserving focus trap/restore, Esc, scroll lock (multi-lock token), stack/nesting, `preventCloseWhileBusy`, and reduced-motion (`data-motion=reduce` / `prefers-reduced-motion` disables). Ensure closed dialogs are `inert`/`aria-hidden` and not focusable.
  - Give `.modal-backdrop`/`.modal-panel` (custom dialogs) the same enter/exit tokens.
- **Explicit Stage 1 inclusion (lifecycle only) — FOUR dialog instances across TWO files:** `src/app/apply/apply-form.tsx` (1) photo crop (L168), (2) camera capture (L295), (3) submission confirmation (L1078); and `src/app/apply/signature-field.tsx` (4) before-sign confirmation (L518). ALL FOUR are in scope for modal lifecycle, focus handling, keyboard (Esc/Tab), and scroll-lock changes to their `.modal-backdrop`/`.modal-panel` wrappers ONLY. Their photo cropping, camera capture, and signature behavior are explicitly OUT of scope and must remain byte-for-byte unchanged. Limit edits to the dialog wrapper/lifecycle; do not refactor business logic. Functional verification in Stage 7 must cover all four.
- Validate: `lint`, `typecheck`, and the new `test:modal` (see Stage 7). Record diff. Stop if uncertain.

### Stage 2 — App shell + shared components
- `src/components/admin-shell.tsx`, `display-preferences.tsx`, `theme-toggle.tsx`, `globals.css` (shell/sidebar/prefs classes): refine nav grouping/active/hover, topbar/account controls, responsive drawer, density application to nav/cards/tables, font-scale safety (no clipping), smooth collapse, restrained hovers. Keep Light primary; do not overwrite saved prefs; keep Dark/Twilight coherent.
- Standardize (only where it reduces real duplication): buttons, fields, cards/panels, tables/filters/pager, badges, menus/popovers (`select-field`, `date-time-picker`), toasts/feedback, empty/error/loading (`skeletons`, `list-card`), file/image preview, avatar/account menu. Avoid over-abstraction.
- Validate: `lint`, `typecheck`; visual check all 3 themes × densities × fonts.

### Stage 3 — Dashboard
- `src/app/admin/(shell)/page.tsx`, `components/dashboard/{dashboard-sections,monthly-submissions,global-search}.tsx`, `globals.css` (metric/ax-* classes): refine KPI hierarchy, needs-attention actions, monthly chart, recent apps table, recent activity, search/QR shortcuts, responsive density. Real data only; preserve `SectionError` fallbacks and existing queries/actions.

### Stage 4 — Core admin workflows
- Applications: `applications/page.tsx`, `applications/[id]/{page,edit-form,application-actions}.tsx`.
- `validation/validation-manager.tsx` (date inputs, tables, create form).
- `print/page.tsx`, `print/{print-select,batch-row,batch-progress-cell}.tsx`, `(print)/print/[id]/{page,print-workflow,printer-check,printed-confirmation}.tsx`.
- `template/page.tsx`, `template/template-editor.tsx` (range controls — verify Stage 1 fix; ID preview untouched).
- Preserve all filters/sort/pagination, batch confirm dialog, print-progress state machine, template versioning, card preview/print fidelity.

### Stage 5 — Admin support pages
- `qr/{page,qr-manager}.tsx`, `notifications/{page,retry-button,notifications-live-sync}.tsx`, `audit/page.tsx`, `profile/{page,profile-editor}.tsx`. Refine hierarchy/tables/forms/states; preserve retry, live-sync, avatar upload, security badge.

### Stage 6 — Auth + student-facing
- `admin/login/{page,login-form,device-theme}.tsx` + 2 CSS modules (already token-based; light-first, verify dark/twilight if device-theme allows).
- `setup/{page,setup-form}.tsx`, `apply/{page,apply-form,signature-field,open-in-browser}.tsx`, `acknowledge/page.tsx`.
- Preserve token gating, photo upload/crop, signature capture, validation, submission, acknowledgement, expiry/error states, and the custom dialogs (now with Stage 1 transitions).

### Stage 7 — Full regression + visual QA
- Run `lint`, `typecheck`, `build`, all applicable unit tests (incl. `test:modal`), and DB-backed tests against isolated `*_test` DB only.
- **Browser visual QA:** first VERIFY `DATABASE_URL` targets the intended LOCAL dev DB (record host/db, no secrets); if not, STOP and report. Then use the non-migrating dev command `npm run dev:local` (NOT `npm run dev`, which runs the migration runner). Do NOT run migrations or change schemas. Use the live browser preview already running inside the IDE; sign in with the provided admin credentials (username `admin_monmon`, password `adminpassword`). If login fails, STOP and report the exact cause — do not alter credentials/auth data. Record which routes/states were actually inspected in the running app.
- **`test:batch-integration` comparison (do NOT pre-classify as harmless):**
  1. Rerun the exact Step 0 command (`npm run test:batch-integration`) after implementation.
  2. Compare full output, isolated `_test` DB name, and server `VERSION()` against the Step 0 baseline bundle.
  3. Classify as unchanged-baseline vs regression ONLY from that diff. If changed, investigate (UI-only: do NOT alter migrations/schema; report instead).
  4. Do NOT reset/switch branches destructively to reproduce; the Step 0 bundle is the reference.
- **Modal regression verification (automated + functional):**
  - Automated (supported infra): extract modal focus/stack/exit logic into a DOM-free module (e.g. `src/components/modal/modal-logic.ts`) and add `tests/modal-lifecycle.test.ts` (node:test) covering: focusable-element filtering, Tab wrap decision (first/last), topmost-of-stack resolution, nested-stack push/pop, and exit-transition state transitions (open→closing→closed) including reduced-motion short-circuit. Add `test:modal` script. Do not add dependencies.
  - Functional (manual, in running app via `npm run dev:local` + IDE live preview — required because no DOM test harness exists): verify for the shared `Modal` AND all FOUR student dialogs (photo crop, camera capture, submission confirmation, before-sign): open, close (button/backdrop/Esc), Escape, focus trap, focus restoration to trigger, scroll lock + restore (and nested lock counting), nested modals, `preventCloseWhileBusy`, and reduced-motion (no animation, immediate state). Do NOT sacrifice any existing modal behavior to achieve the animation; if a conflict arises, keep behavior and adjust the animation.
- **Visual QA matrix (no exhaustive claim):** every route in {Light, Dark, Twilight} (3 themes, all routes). For the remaining preference axes use a pairwise/representative matrix + targeted stress tests, and RECORD exactly which combinations were inspected:
  - Density: default everywhere; compact + comfort on a representative subset (dashboard, applications list, print, template, a form-heavy page).
  - Font size: default everywhere; small + xlarge (and large where space is tight) on the subset above.
  - Typeface: default (Inter) everywhere; one serif (Georgia) + one wide (Verdana) + one compact (Calibri) on the subset.
  - High contrast: on the subset (dashboard, applications, a dialog, a table).
  - Reduced motion: on the subset with a dialog + sidebar collapse + theme switch.
  - Color filters: one filter (e.g. deuteranopia) + grayscale on the subset with status badges/charts.
  - Stress tests: xlarge font + compact density together; high-contrast + Twilight; long student names/overflow in tables; narrow (≤640px) and mid (641–900px) widths for shell drawer, tables, dialogs, range/photo-crop, signature, template preview.
  - Also: dialogs (open/close/focus/Esc/nested), range + photo-crop, signature capture, template preview, and actual print output/card dimensions (CR80 53.98×85.6mm).
  - If browser inspection is unavailable for any cell, state exactly what could not be verified. Never claim exhaustive coverage unless every listed combination was actually inspected. Do not claim zero bugs.

## 3. Final report (deliver after Stage 7)
Route-by-route status table; shared components changed; design-system/theme changes; preserved behaviors; exact commands run + results (incl. `test:modal`); the `test:batch-integration` Step 0 baseline bundle vs post-implementation rerun (exact command, isolated `*_test` DB name, server `VERSION()`, full output, and the comparison verdict); visual QA via `npm run dev:local` + IDE live preview (credentials used) as the exact inspected matrix + unverified cases; remaining defects/risks; final `git status --short --branch`; concise diff summary; explicit confirmation no commit/push/deploy/reset/clean occurred.

## 4. Open decisions (defaults chosen; flag if wrong)
- Keep existing preference model (admin default Light, public pages follow device) — do NOT force Light on public pages or overwrite saved prefs.
- `.confirm-backdrop`/`.confirm-dialog` CSS is unused; leave in place unless trivially removable without risk.
- No ID template import/export work in this task (deferred).