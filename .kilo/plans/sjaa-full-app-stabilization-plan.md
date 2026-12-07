# SJAA Student ID System — Full-Application Stabilization Plan

## 0. Repository Preflight (COMPLETED)
- Branch: `feature-adjustments` ✓ (HEAD: f26faec00d2508953f48531244ce65d3ada6a8b0)
- Remote: `origin/feature-adjustments` matches local HEAD ✓
- Stable branch `main` at df80fac27c72f204699a567b69fc7fe5a339e6d6 (untouched) ✓
- Working tree clean ✓

## 1. Route & Feature Inventory — IN PROGRESS (all TO AUDIT until inspected)

A successful route response alone does not count as functional verification. The final audit must cover every page route, every API endpoint, important nested client components, buttons, forms, tabs, dialogs, filters, tables, navigation, loading/error/empty/success states, backend validation, authorization, data integrity, side effects, responsive layouts, and rendering behavior.

### Page Routes
| Route | File | Status |
|-------|------|--------|
| `/` | `src/app/route.ts` | TO AUDIT |
| `/apply` | `src/app/apply/page.tsx` | TO AUDIT |
| `/apply/[token]` | `src/app/apply/[token]/route.ts` | TO AUDIT |
| `/acknowledge` | `src/app/acknowledge/page.tsx` | TO AUDIT |
| `/setup` | `src/app/setup/page.tsx` | TO AUDIT |
| `/admin/login` | `src/app/admin/login/page.tsx` | TO AUDIT |
| `/admin` (dashboard) | `src/app/admin/(shell)/page.tsx` | TO AUDIT |
| `/admin/applications` | `src/app/admin/(shell)/applications/page.tsx` | TO AUDIT |
| `/admin/applications/[id]` | `src/app/admin/(shell)/applications/[id]/page.tsx` | TO AUDIT |
| `/admin/validation` | `src/app/admin/(shell)/validation/page.tsx` | TO AUDIT |
| `/admin/print` | `src/app/admin/(shell)/print/page.tsx` | TO AUDIT |
| `/admin/print/[id]` | `src/app/admin/(print)/print/[id]/page.tsx` | TO AUDIT |
| `/admin/qr` | `src/app/admin/(shell)/qr/page.tsx` | ISSUE A (responsive) |
| `/admin/notifications` | `src/app/admin/(shell)/notifications/page.tsx` | TO AUDIT |
| `/admin/audit` | `src/app/admin/(shell)/audit/page.tsx` | TO AUDIT |
| `/admin/profile` | `src/app/admin/(shell)/profile/page.tsx` | TO AUDIT |
| `/admin/template` | `src/app/admin/(shell)/template/page.tsx` | TO AUDIT |
| `/admin/visual-regression` | `src/app/admin/visual-regression/page.tsx` | TO AUDIT (accessibility/scope) |

### API Routes
| Route | File | Status |
|-------|------|--------|
| (all 28 endpoints) | `src/app/api/...` | TO AUDIT |

## 2. Confirmed Issues & Required Fixes

### Issue A: QR Code Page Responsive Layout (`/admin/qr`) — P2 `frontend`, `responsive`
**Root Cause (suspected, requires reproduction)**:
- Grid: `lg:grid-cols-12` with `lg:col-span-3` (form) and `lg:col-span-9` (table)
- Fixed column widths via `<col>`: 17%, 12%, 18%, 8%, 19%, 26%
- `.qr-token-manage` has `min-width: 175px` (mobile override already sets `min-width: 0` at ≤760px)
- `.table-scroll` has `overflow-x: auto` but `table-layout: fixed` with percentage cols + min-width conflicts
- Intermediate widths (360–760px) have horizontal overflow
- Button has `white-space: nowrap` (from `.btn`) causing label overflow

**Do not blindly remove `min-width: 175px`** — it may serve a purpose; reproduce first.

**Required investigation**:
1. Reproduce at viewports: 360×800, 390×844, 550×484, 768×900, 1024×900, 1280×800, 1366×768, 1440×900
2. Inspect computed widths, overflow, and grid behavior in devtools
3. Account for admin sidebar reducing content width — `lg` breakpoint is viewport-based, not content-container-based
4. Determine appropriate breakpoints based on usable content width
5. Scope button wrapping/sizing fixes to QR page only — do not globally change `.btn { white-space: normal; }`
6. Preserve table usability, sorting, actions, health details, horizontal scrolling where appropriate

### Issue B: Hydration Mismatch & Dev Indicator — P2 `frontend`, `hydration`

**Confirmed context**:
- `PREFERENCES_BOOT_SCRIPT` intentionally changes root HTML attributes before hydration to apply saved appearance preferences. `suppressHydrationWarning` on `<html>` accounts for this.
- `suppressHydrationWarning` only suppresses mismatches one level deep — it does NOT hide every hydration issue.

**B1: Hydration warning diagnosis (suspected risk, requires reproduction)**
- Reported `data-new-gr-c-s-check-loaded` attribute strongly suggests a browser extension (e.g., Grammarly)
- **Required**: clean-browser test with extensions disabled before attributing warning to app code
- If warning disappears in clean browser → classify as externally injected DOM modification, not app defect
- Do NOT automatically remove `suppressHydrationWarning` from `src/app/layout.tsx`
- Do NOT add global hydration suppression to hide real errors
- Understand `PREFERENCES_BOOT_SCRIPT` behavior before proposing changes

**B2: Date/time consistency (confirmed defects in rendering paths)**
- `qr-manager.tsx`: `formatTokenDate()` must consistently format both date and time using `Asia/Manila`
- `qr-manager.tsx`: `todayIso()` must not depend on differing server/browser local timezones — use a stable Manila-date value for initial render
- `qr-manager.tsx`: `statusOf()` uses `Date.now()` during rendering — evaluate server/client boundary; use stable initial timestamp or post-hydration update if needed
- Dashboard page (`page.tsx`) uses `Date.now()` in Server Component — do NOT classify as hydration defect without concrete evidence
- `validation-manager.tsx` already specifies `Asia/Manila` in its date formatter — do not change unnecessarily
- Footer year: prefer computing year in server-side admin layout and passing as stable prop to `AdminShell` — avoid unnecessary 60-second interval in client component

**B3: Theme consistency (suspected risk)**
- Boot script applies theme before paint; server may render different theme
- Audit server components for theme-dependent rendering
- App uses CSS custom properties driven by `data-theme`; boot script sets before paint → visual flash minimal
- Key risk: server rendering different HTML structure based on theme

**B4: `window`/`document` access during render (suspected risk)**
- Audit multiple components for client-side browser API access during render

### Issue C: `/admin/visual-regression` route (suspected risk)
- Inspect whether accessible in production
- Determine if should be protected or restricted to development/test use
- Must not expose test-only functionality publicly or interfere with normal admin workflow

### Issue D: Generated Test Artifacts Cleanup — P3 `cleanup`, `tooling`
**Required Changes**:
1. Add to `.gitignore`:
   ```
   /test-results/
   /playwright-report/
   /blob-report/
   ```
2. Remove only tracked generated artifacts after inspecting them:
   - `test-results/visual-regression-Visual-R-347d5-arity-Scenario-standard-jhs-chromium/error-context.md`
   - `test-results/.last-run.json`
   - `test-results/visual-regression/*.png`
3. Preserve `tests/` and all source test files
4. Preserve `.kilo/`, `.kilocode/`, `AGENTS.md`

## 3. Defect Classification

| Severity | Definition |
|----------|------------|
| P0 | Data loss, privilege escalation, auth bypass, production outage |
| P1 | Core workflow blocked, incorrect status/eligibility, major API failure |
| P2 | Broken controls, responsive failure, runtime/hydration errors in clean browser |
| P3 | Cosmetic, minor spacing, small a11y issue |

Tags: `frontend`, `backend`, `database`, `security`, `auth`, `workflow`, `rendering`, `responsive`, `accessibility`, `performance`, `hydration`, `tooling`, `cleanup`

## 4. Fix Implementation Order

### Phase 1: Investigation & Reproduction (no source changes)
1. Clean-browser hydration test (extensions disabled) for layout.tsx warning
2. Reproduce QR responsive issues at all target viewports; inspect computed widths/overflow/grid
3. Inspect `/admin/visual-regression` access control and production exposure
4. Inspect tracked test artifacts before removal

### Phase 2: Confirmed Fixes (after reproduction)
1. QR responsive fixes (scoped to QR page, after breakpoint analysis)
2. Date/time consistency fixes in qr-manager.tsx (formatTokenDate, todayIso, statusOf)
3. Footer year: server-computed prop approach
4. Generated artifact gitignore + removal of tracked artifacts

### Phase 3: Full Application Audit
1. Page-by-page browser QA at required viewports
2. API/backend audit (auth, validation, data integrity, side effects)
3. Fix additional issues found
4. Loading/error/empty/success state verification

### Phase 4: Verification
1. `npm run typecheck` and `npm run lint`
2. Unit tests baseline
3. Browser QA in clean browser
4. Responsive verification at all target viewports

## 5. Constraints (maintain throughout)
- `main` remains untouched and stable
- All changes target `feature-adjustments`
- Do not modify real student records or production data
- Use isolated test data and non-migrating browser QA server
- Preserve existing functionality; avoid unrelated refactoring
- Do not commit or push
- Maintain persistent checkpoint between phases
- Do not modify application source files during planning

## 6. Checkpoint

Last updated: 2026-12-07
Phase: Plan refined per user feedback; no source files modified
Next: User reviews revised plan, then implementation begins on `feature-adjustments`
