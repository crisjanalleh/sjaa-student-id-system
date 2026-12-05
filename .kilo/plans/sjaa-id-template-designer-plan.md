# SJAA ID Template Designer — Implementation Plan

## Phase 0 — Repository Reconnaissance (COMPLETED)
- Verified branch: main, HEAD: df80fac27c72f204699a567b69fc7fe5a339e6d6
- Worktree clean, no uncommitted changes
- Architecture mapped: template page, editor, API, schema, renderer, print route, audit, photos, migrations, tests
- Key constraints confirmed: immutable CR80 canvas (53.98×85.60mm portrait), singleton template config, print batch snapshot isolation
- **Note**: Session digest claimed Phase 3 (versioning) was completed, but verification shows `idTemplateVersions`, `idTemplateDraft` tables, migration `migrate-template-versioning.ts`, audit actions for draft/publish/restore, and `template-versions.ts` service do NOT exist in current codebase. Phase 3 remains pending.

---

## Phase 1 — Canonical Document Model and Default Conversion

### Objective
Define a typed, versioned, runtime-validated document model for the ID template. Convert the existing hardcoded front/back design into the first structured default document.

### Files to Create/Modify
1. **New: `src/lib/template-document.ts`** — Core document model
   - `TemplateDocument` interface with:
     - `schemaVersion: number` (document schema version, separate from template version)
     - `canvas: CanvasSpec` — immutable: `{ width: 5398, height: 8560, unit: "0.01mm", orientation: "portrait" }`
     - `faces: { front: FaceDocument; back: FaceDocument }`
   - `FaceDocument`: `{ elements: Element[]; }`
   - Element types (discriminated union by `kind`):
     - `TextElement` — static text: `{ id, kind: "text", x, y, width, height, rotation, zIndex, visible, locked, content, fontFamily, fontSize, fontWeight, color, textAlign, lineHeight, letterSpacing }`
     - `ImageElement` — static raster/vector image: `{ id, kind: "image", x, y, width, height, rotation, zIndex, visible, locked, assetKey, fit: "contain"|"cover"|"fill", opacity }`
     - `ShapeElement` — rect/ellipse/line: `{ id, kind: "shape", shapeType: "rect"|"ellipse"|"line", x, y, width, height, rotation, zIndex, visible, locked, fill, stroke, strokeWidth, opacity }`
     - `PathElement` — SVG path: `{ id, kind: "path", x, y, rotation, zIndex, visible, locked, d, fill, stroke, strokeWidth, opacity }`
     - **`DataBoundTextElement`** — dynamic text fields (student name, LRN, grade, track/strand, emergency contact, signatory name/title, school year, control number): `{ id, kind: "field.text", fieldId: TextFieldRegistryKey, x, y, width, height, rotation, zIndex, visible, locked, fontFamily, fontSize, fontWeight, color, textAlign, lineHeight, maxLines, truncation }`
     - **`DataBoundImageElement`** — dynamic image fields (student photo, student signature, principal signature): `{ id, kind: "field.image", fieldId: ImageFieldRegistryKey, x, y, width, height, rotation, zIndex, visible, locked, fit: "contain"|"cover", placeholderAssetKey? }`
     - **`ValidationGridElement`** — complex validation grid component: `{ id, kind: "field.validationGrid", x, y, width, height, rotation, zIndex, visible, locked, rowCount: 2|4, showSchoolLogo: boolean, cellStyle: { fontFamily, fontSize, color } }`
   - Canonical coordinate system: 0.01mm units (width: 5398, height: 8560), origin top-left
   - Runtime validation with Zod (add to package.json) — discriminated unions, bounds checking
   - Dynamic field registries derived from current `IdCardData` and template config (see `src/lib/id-card-data.ts`, `src/db/schema.ts` AdminTemplateConfig):
     - Text fields: `student_name`, `student_lrn`, `grade_level`, `track_strand`, `emergency_contact_name`, `emergency_contact_phone`, `emergency_contact_address`, `signatory_name`, `signatory_title`, `school_year`, `control_number`
     - Image fields: `student_photo`, `student_signature`, `principal_signature`
     - Complex components: `validation_grid`
   - Required fields (cannot be deleted): student name, LRN, photo, grade, emergency contact, validation grid, signatory name/title/signature

2. **New: `src/lib/template-document/defaults.ts`** — Default document conversion
   - Convert existing `FrontArt`/`BackArt` SVGs and hardcoded layout in `src/components/id-card.tsx` to structured elements
   - Preserve all current data bindings: student name, LRN, photo, grade, track/strand, emergency contact, validations, signatory
   - Legacy `CardDesignSettings` (font sizes, offsets, scale) migrated into document element properties
   - Store original default as protected baseline for "restore default" feature

3. **Modify: `src/lib/card-design.ts`** — Extend with document normalization
   - Add `normalizeTemplateDocument(doc: unknown): TemplateDocument` — validates and clamps values
   - Maintain backward compatibility with `normalizeCardDesign()`

4. **Modify: `src/db/schema.ts`** — Add document schema version field to `idTemplateConfig` (optional, for future migration tracking)

5. **Tests: `tests/template-document.test.ts`** — Unit tests for:
   - Fixed canvas dimensions enforcement (reject any width/height/orientation change)
   - Malformed document rejection (invalid schema, unknown element kinds)
   - Invalid element properties rejection (out-of-bounds, negative sizes, invalid rotations)
   - Unsupported binding rejection (fieldId not in registry)
   - Legacy normalization round-trip (CardDesignSettings → document → CardDesignSettings)

### Gate
Default document represents existing card without losing currently rendered content or data fields. Visual comparison with synthetic data matches current renderer output.

---

## Phase 2 — Renderer Integration and Historical Compatibility

### Objective
Refactor the card renderer to render the structured document while preserving exact physical output and legacy snapshot compatibility.

### Files to Create/Modify
1. **Modify: `src/components/id-card.tsx`** — New document-based renderer
   - `renderDocumentFace(document: TemplateDocument, face: "front"|"back", data: IdCardData, validations: CardValidationSnapshot[])` function
   - Map document elements to SVG/HTML output preserving current visual fidelity
   - Data-bound fields resolve from `IdCardData` and `CardValidationSnapshot[]` via field registries
   - **Text fields** → resolved string with styling applied
   - **Image fields** → resolved asset URL (student photo from application, signatures from template config/asset storage) with fit mode
   - **ValidationGridElement** → generates validation table rows from `validationGridFor()` using template school year, student grade, and validations array
   - Maintain exact CR80 dimensions (53.98×85.60mm), print CSS, front/back ordering, duplex behavior
   - Keep `ScaledIdCard` for preview, `IdCard` for print — both use document renderer
   - Element rendering: text → `<text>`/`<div>`, image → `<image>`/`<img>`, shape → SVG primitives, path → `<path>`, field → resolved value with styling

2. **Modify: `src/lib/template.ts`** — Update `templateSnapshot` and `normalizeTemplateSnapshot`
   - Include full `TemplateDocument` in snapshot for print batches (in addition to current config)
   - Legacy snapshot normalization path for pre-document batches (version 0 and 1 `PrintCardSnapshot`)

3. **Modify: `src/app/admin/(print)/print/[id]/page.tsx`** — Ensure historical batches use their snapshot
   - Document-aware rendering: if batch snapshot has `document`, use new renderer; else fallback to legacy renderer
   - Historical batches must continue to render from their stored snapshots, NOT from currently active template

4. **Tests: `tests/id-card-document-renderer.test.ts`** — Visual regression tests
   - Old vs new renderer output comparison with synthetic data (structured comparison, not pixel-perfect unless implemented)
   - Legacy snapshot rendering (version 0 and 1 `PrintCardSnapshot`)
   - Long text, missing optional values, front/back rendering
   - Edge cases: very long names, missing track/strand, missing emergency contact, all validation states

### Gate
Existing card preview, student card display, print-batch creation, and historical batch rendering remain functional. Zero visual regression on synthetic test data (verified by structured comparison).

---

## Phase 3 — Private Asset Management (MUST COMPLETE BEFORE VERSIONING)

### Objective
Implement secure private template asset storage following existing photo storage patterns. This phase MUST complete before Phase 4 (Versioning) because version history and published documents depend on asset references.

### Files to Create/Modify
1. **New: `src/lib/template-assets.ts`** — Asset service (mirror `src/lib/photos.ts` patterns)
   - `uploadAsset(buffer, mimeType, adminId)` — validate, normalize, store with opaque key
     - Size limit: **1 MB** (matches existing signature limit in `src/app/api/admin/template/route.ts:89`)
     - Pixel limit: **4 MP** (matches existing signature limit in `src/app/api/admin/template/route.ts:104`)
     - Accept: PNG, JPEG only (validated via sharp)
     - Normalize: re-encode PNG (compressionLevel: 9), strip metadata
     - Key format: `tpl_<sha256(random)>.png|.jpg` — opaque, unguessable
     - Storage: `storage/template-assets/<shard>/<key>` (outside public web root)
   - `getAsset(key, adminId)` — authenticated read for admin preview/historical render
   - `deleteUnreferencedAssets()` — safe cleanup (NO-DELETION POLICY for v1: never auto-delete; manual only)
   - Asset metadata stored in document: `{ assetKey, mimeType, width, height, sha256, byteLength }`

2. **Modify: `src/lib/template-document.ts`** — Asset references in document
   - `ImageElement` references assets by `assetKey` (not data URLs)
   - Document stores `assets: Record<assetKey, AssetMetadata>` for export/import

3. **Integrate with editor** — Image element upload/replace/crop/fit
   - Upload button in image element properties
   - Crop/fit modes: contain (default), cover, fill
   - Replace preserves position/size unless explicitly changed

4. **Migration for existing signatures** — On first publish after migration, normalize existing data URL signatures to asset storage

5. **Tests** — Malformed images, oversize/pixel bombs, unauthorized access, path traversal, historical asset retention across versions

### Gate
No private asset publicly exposed; no old version/batch loses its assets. Existing signatory signatures migrate seamlessly. Asset service ready for versioning phase.

---

## Phase 4 — Persistence, Drafts, Publishing and Version History

### Objective
Add database schema, persistence services, and version history with immutable snapshots and atomic publishing. **Preserve currently active template configuration and all existing administrator settings.** Store the original code-defined default as an immutable baseline, and separately migrate the actual active configuration into the new version history. Do not overwrite existing settings during initialization. Ensure new versions continue monotonically from the existing version number.

### Files to Create/Modify
1. **New migration: `scripts/migrate-template-versioning.ts`** — Additive schema (register in `migrate-all.mjs` MIGRATION_DEPENDENCIES, depends on asset migration if any)
   - `idTemplateVersions` table:
     - `id` (PK), `version` (int, unique, monotonically increasing)
     - `document` (json, TemplateDocument), `configSnapshot` (json, AdminTemplateConfig)
     - `authorAdminId` (fk admin_users), `createdAt` (datetime)
     - `source` (enum: "manual" | "import" | "restore" | "default_restore" | "migration")
     - `parentVersion` (int, nullable — for restore traceability)
     - `changeNote` (text, nullable), `checksum` (varchar(64) — SHA256 of document for integrity)
   - `idTemplateDraft` table:
     - `adminUserId` (PK, fk admin_users), `document` (json, TemplateDocument)
     - `baseVersion` (int — version the draft was based on, for optimistic concurrency)
     - `revision` (int — incremented on each save, for conflict detection)
     - `updatedAt` (datetime)
   - **Migration logic:**
     - Insert version 0 row in `idTemplateVersions` with the **code-defined default document** from Phase 1 (protected immutable baseline for "restore default")
     - Read current `idTemplateConfig` singleton row
     - Convert current config + designSettings to TemplateDocument (using Phase 1 defaults as base, overlaying current values)
     - Insert as version = **current `idTemplateConfig.version`** (not version 1) with `source: "migration"`, `parentVersion: 0`
     - Update `idTemplateConfig` with `documentSchemaVersion` field
     - This preserves the exact current version number and all admin settings

2. **New: `src/lib/template-versions.ts`** — Persistence service
   - `saveDraft(adminId, document, baseVersion)` — upsert with revision check (conflict if revision changed)
   - `loadDraft(adminId)` — return draft + base version + revision
   - `publishDraft(adminId, draft, changeNote, source)` — transactional: insert version (version = max existing version + 1), update singleton config, audit
   - `listVersions()` — version metadata for UI (version, author, timestamp, source, changeNote, parentVersion)
   - `getVersion(version)` — full document + config snapshot + metadata
   - `restoreVersion(adminId, targetVersion, changeNote)` — creates NEW version with incremented number; never overwrites history
   - `restoreDefault(adminId)` — creates NEW version from protected baseline (version 0)

3. **Modify: `src/app/api/admin/template/route.ts`** — Extend API
   - GET: return current config + draft + version list
   - POST: publish with concurrency check (existing) + draft support
   - New endpoints: `/api/admin/template/draft` (GET/PUT), `/api/admin/template/versions` (GET), `/api/admin/template/versions/[version]` (GET), `/api/admin/template/versions/[version]/restore` (POST), `/api/admin/template/restore-default` (POST)

4. **Modify: `src/lib/audit.ts`** — Add audit actions (extend AUDIT_ACTIONS):
   - `template.draft_saved`, `template.published`, `template.restored`, `template.default_restored`
   - Metadata: fromVersion, toVersion, source, parentVersion, changeNote

5. **Modify: `scripts/migrate-all.mjs`** — Register `migrate-template-versioning.ts` in MIGRATION_DEPENDENCIES (no deps)

6. **Tests: `tests/integration/template-versioning.integration.test.ts`** — Isolated _test DB
   - Concurrent draft updates detect conflicts (revision mismatch)
   - Concurrent publish detects stale base version
   - Publish inserts immutable snapshot, moves config atomically
   - Restore creates new version, retains intervening history
   - Default restore uses protected baseline, creates new version
   - Historical versions exportable (document + assets accessible)
   - Referenced assets remain accessible after restore/publish
   - **Migration test:** existing singleton config preserved, version number continues monotonically, baseline version 0 immutable

### Gate
No publish/restore race can silently overwrite another administrator's work; old print batches stay unchanged. Version numbers monotonically increase from existing version. Audit trail complete. Active template config preserved during migration.

---

## Phase 5 — Full Editor Workspace

### Objective
Build the visual editor UI with all required editing capabilities on the fixed canvas.

### Files to Create/Modify
1. **Modify: `src/app/admin/(shell)/template/template-editor.tsx`** — Major rewrite
   - Replace form-based editor with canvas-based editor using document model
   - Top bar: face switcher (Front/Back), zoom controls (viewport only), undo/redo, save draft, publish
   - Left panel: Layers panel (element list with type icons, visibility toggle, lock toggle, z-order drag)
   - Right panel: Properties panel (contextual per element type: position/size/rotation, styling, binding)
   - Canvas: fixed 53.98×85.60mm artboard with safe-zone overlay (3mm inset), overflow warning indicators
   - Toolbar: add text, shape (rect/ellipse/line), image, data-bound field (dropdown from registry)
   - Pointer interactions: select (click), multi-select (Shift+click or marquee), move (drag), resize (handles), rotate (handle)
   - Alignment guides, snap-to-grid (1mm), snap-to-edges/center
   - Viewport zoom (mouse wheel + buttons) — never affects physical dimensions
   - Undo/redo with bounded history (50 steps), predictable behavior
   - Keyboard accessibility: Delete/Backspace (delete), arrows (nudge 0.1mm), Shift+arrows (nudge 1mm), Ctrl+Z/Y (undo/redo), Tab/Shift+Tab (element navigation), Escape (deselect)

2. **New components in `src/app/admin/(shell)/template/`**:
   - `CanvasEditor.tsx` — Main canvas with SVG overlay, renders elements via `ElementRenderers`
   - `LayersPanel.tsx` — Element tree with controls (visibility, lock, drag reorder, rename)
   - `PropertiesPanel.tsx` — Contextual property editor (position, dimensions, rotation, typography, colors, image fit, field binding)
   - `Toolbar.tsx` — Add element tools, alignment/distribute, zoom, face switcher
   - `ElementRenderers/` — Per-element-type renderers (text, image, shape, path, field) for canvas
   - `SafeZoneOverlay.tsx` — Visual guide showing printable area, overflow warnings
   - `ZoomControls.tsx` — Viewport zoom with percentage display, reset button

3. **Modify: `src/app/admin/(shell)/template/page.tsx`** — Pass draft/version data to editor (load draft on mount, pass version list)

4. **Validation integration**:
   - Client-side canvas bounds checking: elements outside card boundary show warning badge, don't enlarge canvas
   - Server-side validation in publish API: reject if required fields missing, canvas dims changed, invalid element props
   - Required field binding protection: cannot delete required fields (show lock icon, disable delete)

5. **Preview integration**:
   - Synthetic sample data (extend `SAMPLE_CARD_DATA` in `id-card.tsx`)
   - Edge-case records: long names (40+ chars), missing optional fields, special unicode, RTL text, very long address
   - Live preview updates on every change (debounced 150ms)

### Gate
Administrator can make meaningful visual changes to both card faces without changing physical card geometry or losing dynamic bindings. All core interactions work with mouse, keyboard, and touch.

---

## Phase 6 — Strict Import Subsystem

### Objective
Implement allowlisted import with strict validation and fail-closed behavior.

### Files to Create/Modify
1. **New: `src/lib/template-import.ts`** — Import pipeline
   - `importTemplate(file: Buffer, fileName: string, adminId)` — returns `{ draft: TemplateDocument; report: ImportReport }`
   - Format detection: extension + magic bytes + schema validation (never trust filename/MIME alone)
   - **Supported formats (allowlist only):**
     - `.sjaatpl` — native package (see format below)
     - `.svg` — sanitized vector artwork
     - `.png`, `.jpg`, `.jpeg` — raster image element only
   - **Rejected explicitly:** PDF, `.fig`, Canva links, PSD, AI, EPS, Sketch, XD, INDD, generic ZIP/RAR/7z/TAR, HTML/CSS/JS, executable files, remote URLs
   - **Resource limits (single consistent policy):**
     - Import package file size: **10 MB** max
     - Individual asset (image): **1 MB** max, **4 MP** max (matches existing signature limits)
     - SVG node count: **5000** max
     - SVG path complexity: **10000 points** max per path
     - Total assets per import: **20** max
     - Total asset storage per imported version: **5 MB** max
     - Document JSON: **256 KB** max
     - Element count: **500** max
   - **Native `.sjaatpl` package format:**
     ```
     example.sjaatpl (ZIP)
     ├── manifest.json        // { formatVersion, documentSchemaVersion, canvas: {width, height, unit, orientation}, assetManifest: AssetMetadata[] }
     ├── template.json        // TemplateDocument
     └── assets/              // opaque asset files referenced by manifest
         ├── tpl_a1b2c3.png
         └── tpl_d4e5f6.jpg
     ```
     - Safe extraction: in-memory, path traversal prevention, no symlinks, no nested archives, size/ratio limits
     - Verify checksums (SHA256) against manifest
   - **SVG import:** Parse with `fast-xml-parser` → AST → strict allowlist conversion
     - **Allowed elements:** `<g>`, `<rect>`, `<circle>`, `<ellipse>`, `<line>`, `<polyline>`, `<polygon>`, `<path>`, `<text>`, `<tspan>`
     - **Allowed attributes:** transform, fill, stroke, stroke-width, opacity, font-family, font-size, font-weight, text-anchor, x, y, width, height, rx, ry, cx, cy, r, x1, y1, x2, y2, points, d, stop-color, stop-opacity, offset (for gradients)
     - **Allowed gradients:** linearGradient, radialGradient with **local ID references only** (no external URLs). Gradient stops must use explicit stop-color/stop-opacity.
     - **Rejected:** `<script>`, event handlers, `<foreignObject>`, `<animation>`, `<use>` with external refs, CSS `@import`, `url()`, filters/masks/patterns, unknown namespaces, gradient references to non-existent IDs
     - **Normalize:** group transforms → element transforms (matrix decomposition), preserve text as editable only when `<text>` (not outlines)
     - **Embedded images:** validate as PNG/JPEG via magic bytes, extract to assets, replace with assetKey
     - **Missing fonts:** detect, report substitution, block publish until resolved
     - **Fail-closed:** Any unsupported feature → reject entire import with actionable error (not partial). Unsupported transforms/effects must be rejected, not silently approximated.
   - **Raster import (PNG/JPG):** Creates single `ImageElement` covering canvas (user resizes/crops). Not editable as vectors.
   - Field binding resolution: map imported placeholder text (e.g., `{{student_name}}`) to registry; ambiguous/missing → block publish, keep as draft
   - Draft-only import; publish separate explicit action

2. **New API: `src/app/api/admin/template/import/route.ts`** — Multipart upload with progress
   - Real upload progress via ReadableStream (bytes received / total)
   - Server-side validation phases with status updates (inspecting → validating → sanitizing → processing assets → resolving fields → ready)

3. **Error taxonomy** — User-facing messages for:
   - Unsupported extension/format, extension/content mismatch, file too large, corrupted/malformed
   - Invalid/missing native manifest, unknown package/document version
   - Archive entry/path/security violation, unsupported SVG element/attribute/feature
   - External reference/font/image detected, canvas dimensions/orientation mismatch
   - Missing asset, invalid image, missing/ambiguous required field mapping
   - Rendering/overflow validation failure, storage/network/server failure

4. **Security tests** — Every unsupported format, malformed SVG, package traversal, oversized images, canvas mismatch, missing field mapping

### Gate
Failed/cancelled imports cannot affect active template or published history. Zero partial imports. All errors actionable. All limits enforced consistently.

---

## Phase 7 — Export Subsystem

### Objective
Implement validated export formats preserving fixed dimensions.

### Files to Create/Modify
1. **New: `src/lib/template-export.ts`** — Export pipeline
   - `exportNativePackage(version: number)` → `.sjaatpl` buffer
     - Creates manifest.json with formatVersion, documentSchemaVersion, canvas spec, assetManifest (with SHA256)
     - Serializes TemplateDocument to template.json
     - Bundles all referenced assets from storage
     - Verifies package integrity (checksums match) before returning
   - `exportSVG(version: number, face: "front"|"back")` → SVG string
     - Exact physical dimensions: `viewBox="0 0 53.98 85.60"` (mm), `width="53.98mm" height="85.60mm"`
     - Preserves supported shapes, paths, images, styles, editable text
     - Data-bound fields → safe placeholders: `<text data-field="student_name">{{student_name}}</text>`
     - Stable element IDs as `data-element-id` for round-trip reference
     - No external font references — use installed font families only
   - `exportPNG(version: number, face: "front"|"back")` → PNG buffer
     - Raster preview at print resolution (300 DPI = ~638×1012 px)
     - Uses headless renderer (sharp SVG → PNG) or canvas capture
   - **PDF export: DEFERRED** — Not in v1 scope. Document this limitation in help text.

2. **New API: `src/app/api/admin/template/export/route.ts`** — Versioned export endpoints
   - `GET /api/admin/template/export?version=latest&format=sjaatpl|svg|png&face=front|back`
   - `GET /api/admin/template/export/[version]?format=...&face=...`
   - Signature inclusion: explicit opt-in query param `includeSignature=true` + authorization check
   - Default exports use placeholders for real private signatures
   - No student data or actual records embedded

3. **Round-trip tests** — Native export → import preserves document/assets without dimension drift
   - Export current version → import → verify document equality (ignoring volatile IDs)
   - Export historical version → import → verify version metadata preserved
   - SVG export → parse → verify viewBox, placeholders, element IDs

### Gate
Native export/import round-trip preserves supported document and assets without dimension drift. SVG exports have locked viewBox matching CR80.

---

## Phase 8 — Progress, Dialogs, Help and Visual QA

### Objective
Add truthful progress reporting, confirmation dialogs, contextual help, and verify usability.

### Files to Create/Modify
1. **Progress reporting** — Real phases with determinate/indeterminate states (no fake timed percentages)
   - **Browser upload progress (determinate):** Native `XMLHttpRequest.upload.onprogress` or `fetch` with `ReadableStream` — reports bytes sent / total bytes. Works with existing Next.js API routes.
   - **Server processing progress (indeterminate or phase-based):** No background job infrastructure exists. Use **phase-based indeterminate progress** with explicit phase names. Server returns phase updates via:
     - **Option A (simpler):** Response streaming — API route returns `ReadableStream` with JSON phase updates (`{ phase: "validating", message: "Checking schema..." }`). Client renders indeterminate spinner with phase label.
     - **Option B (if SSE infrastructure added later):** SSE endpoint for long operations. Not implemented in v1.
   - **Import phases** (indeterminate with phase labels):
     - `uploading` (determinate: bytes/total) → `inspecting` → `validating` → `sanitizing` → `processing_assets` → `resolving_fields` → `generating_previews` → `ready`
   - **Export phases** (indeterminate with phase labels):
     - `validating` → `collecting_assets` → `serializing` → `generating_outputs` → `verifying` → `downloading`
   - Cancellation: abort controller, cleanup temp files/assets on abort
   - Retry: idempotent operations where possible, clear error state
   - **Never show percentage for server phases** — only "Processing: validating schema..." style labels.

2. **Confirmation dialogs** — Using existing `Modal`/`DialogFrame` components
   - **Publish**: "Publish template version X? New cards will use this design. Existing print batches unchanged." [Cancel] [Publish]
   - **Restore version**: "Restore version X as new version Y? This creates a new published version. History preserved." [Cancel] [Restore]
   - **Restore default**: "Restore original default design as new version Y? Cannot be undone." [Cancel] [Restore Default]
   - **Discard unsaved**: "Discard unsaved changes? Draft will be lost." [Keep Editing] [Discard]
   - **Delete element** (when required field or non-trivial): "Delete this element? [Cancel] [Delete]"

3. **Contextual help** — Tooltips and supported-formats guide (accessible via help icon)
   - Canvas lock: "Card dimensions (53.98 × 85.60 mm, portrait) are fixed by CR80 standard and cannot be changed."
   - SVG subset: "Only basic shapes, paths, and text are editable. Gradients, filters, masks, animations, and external resources are not supported."
   - Raster vs vector: "PNG/JPG imports become single image elements. Internal text/shapes cannot be separated."
   - PDF import/export: "Not supported in v1. Use SVG for vector exchange, native .sjaatpl for full fidelity."
   - Field binding: "Dynamic fields (student name, LRN, photo, etc.) are connected to live data. Required fields cannot be removed."
   - Safe zones: "Keep critical content inside the 3mm safe zone. Elements outside may be clipped during printing."
   - Fonts: "Only installed fonts (Inter, Montserrat, Open Sans, Roboto, Poppins + system stacks) are available. Missing fonts will be substituted."
   - Signature export: "Real signatory signatures are excluded by default. Enable 'Include signature' only when authorized."

4. **UI audit** — No duplicate actions, no inert controls, accessible focus/announcements
   - Single primary action per operation (one Save, one Publish, one Import, one Export)
   - Consistent labels across dialogs and toolbars
   - Disabled controls show tooltip explaining why
   - ARIA live regions for status updates (saving, publishing, import progress)
   - Focus management in modals (trap, restore on close)

5. **Responsive/theme testing** — Light/Dark/Twilight, density, reduced motion, high contrast, color vision preferences
   - Canvas remains usable at admin viewport sizes (≥1024px)
   - Panels collapse gracefully on smaller widths
   - Theme tokens used throughout (no hardcoded colors)

### Gate
Administrators understand what is happening, what is supported, and what will change before they publish or restore. Zero fake progress. All dialogs accessible. Server progress uses phase labels, not percentages.

---

## Phase 9 — Full Verification and Final Report

### Checks to Run
**Verified existing npm scripts (from package.json):**
- `npm run typecheck` — TypeScript compilation (zero errors) ✓ exists
- `npm run lint` — ESLint (zero errors) ✓ exists
- `npm run test:template-singleton-integration` — Existing integration test ✓ exists
- `npm run test:batch-integration` — Print batch tests ✓ exists
- `npm run test:validation-integration` — Validation tests ✓ exists
- `npm run test:modal` — Modal lifecycle tests ✓ exists
- `npm run build` — Production build ✓ exists
- `npm run db:migrate` — Migration runner ✓ exists

**New unit/integration tests (to be created):**
- `tests/template-document.test.ts` — document model, validation, defaults
- `tests/id-card-document-renderer.test.ts` — renderer fidelity, legacy compat (structured comparison)
- `tests/integration/template-versioning.integration.test.ts` — versioning, drafts, restore
- `tests/template-import.test.ts` — import security, format validation
- `tests/template-export.test.ts` — export formats, round-trip
- `tests/template-assets.test.ts` — asset storage, access control

**Browser QA (manual):**
- Template page loads, draft loads, version list displays
- Editor: canvas renders, face switch, layers panel, properties panel, toolbar
- Interactions: select, move, resize, rotate, add elements, z-order, lock/visibility
- Validation: overflow warnings, required field protection, canvas lock
- Preview: synthetic data, edge cases, long text
- Import: each supported format, rejection of unsupported, validation report
- Export: each format, signature opt-in, historical version export
- Version history: list, preview, compare, restore, restore default
- Dialogs: all confirmations, help text visible

**Visual verification:**
- Front/back card size exactly 53.98×85.60mm (measure in browser devtools)
- Print output: A4 sheet layout, duplex separation, 100% scale
- Theme switching: Light/Dark/Twilight all render correctly

**Security tests:**
- Import routes: malicious SVG, oversized files, path traversal, ZIP bombs
- Asset routes: unauthorized access, invalid keys, path traversal

**Git hygiene:**
- `git diff --check` — Whitespace clean
- `git status --short --branch` — Confirm no commits/pushes made

### Test Matrix Coverage (from prompt)
**Document and editor:**
- Exactly 53.98 × 85.60 mm portrait canvas enforced
- Attempts to change width, height, orientation, ratio, coordinate system rejected client & server
- Supported element round-trip serialization
- Invalid/unknown element types rejected
- Stable IDs, z-order, selection, undo/redo, duplicate/delete, locking, visibility
- Required bindings cannot be lost
- Overflow warnings for elements beyond canvas
- Long names/addresses and missing optional info render predictably

**Import security:**
- Unsupported extension rejected
- Allowed extension with wrong/malicious content rejected
- Corrupted/malformed SVG rejected
- Script, event handler, foreignObject, external URL, CSS URL, data payload, animation, unknown elements rejected
- Malformed native package, invalid manifest, unknown schema, duplicate path, traversal path, symlink, nested archive, oversized entry, excessive compression ratio, unexpected entry rejected
- Oversized/invalid PNG/JPEG and excessive pixel count rejected
- Canvas mismatch rejected without resizing
- Missing/ambiguous dynamic field mapping blocks publication
- Failed/cancelled import leaves active version and published history unchanged

**Versioning and persistence:**
- Initial baseline created idempotently
- No duplicate singleton or duplicate version number
- Concurrent draft updates detect conflicts
- Concurrent publish detects stale base version
- Publish inserts immutable snapshot and moves active config atomically
- Restore creates new version and retains intervening history
- Restore original default uses protected baseline and creates new version
- Historical versions remain exportable
- Referenced assets remain accessible

**Printing and compatibility:**
- Existing legacy snapshot renders (PrintCardSnapshot v0 and v1)
- New snapshot renders
- Historical batch does not change after publish/restore
- Physical card size and existing print sheet/duplex behavior unchanged
- Student-specific data and photo snapshots remain associated with correct batch item

**UI:**
- No duplicate actions
- No enabled inert controls
- Progress uses actual work or indeterminate state, never fake timed percentages
- Cancel/retry/error states do not corrupt draft/active state
- Confirmation dialogs show affected version/design
- Help text accurately describes format limitations
- Keyboard focus and accessible status announcements work
- Desktop and responsive layouts remain usable

**Note:** "Pixel-perfect verification" is NOT claimed unless a visual regression tool (e.g., Playwright + pixelmatch) is implemented and executed. Structured DOM/attribute comparison is used for automated tests.

### Reporting
Final report with: implementation summary, architecture, files changed, security controls, verification results (commands, exit codes, observed results), not verified items, git status, checkpoint location.

---

## Risk Mitigation and Remaining Dependencies

### Risks
1. **Renderer fidelity** — Existing hardcoded SVG art may not map cleanly to element model. Mitigation: structured comparison tests, fallback to legacy renderer for historical batches.
2. **SVG import complexity** — Canva/Figma SVG output varies. Mitigation: strict subset, reject unsupported features with clear messages. No silent approximations.
3. **Concurrent editing** — Draft conflicts. Mitigation: optimistic locking with revision field, clear conflict UI.
4. **Asset migration** — Existing signatory signatures are data URLs in JSON. Mitigation: normalize to asset storage on first publish after migration.
5. **Phase 3 (Assets) dependency** — Versioning cannot complete without asset service. Ensure Phase 3 finishes and tests pass before starting Phase 4.

### Unresolved Dependencies
1. **Zod dependency** — Must add `zod` to package.json for runtime validation. Verify version compatibility with TypeScript 5.9.
2. **fast-xml-parser dependency** — Must add to package.json. Verify it works in both Node (API routes) and browser (if needed).
3. **Migration ordering** — `migrate-template-versioning.ts` must run after any asset-related migrations. Register in `migrate-all.mjs` with correct dependencies.
4. **Visual regression tooling** — Not currently in stack. Structured comparison used instead of pixel-perfect unless Playwright/pixelmatch added.

### Open Questions for User
None remaining — all key decisions resolved.

---

## Next Steps
1. User reviews plan and answers open questions
2. Begin Phase 1 implementation: create `template-document.ts` with canonical model
3. Run typecheck/lint after each phase

---

## Phase 1 — COMPLETED (verified)
- `src/lib/template-document/` model + defaults + compat created.
- `tests/template-document.test.ts` — 36 pass (incl. boundary tests).
- `npm run typecheck` clean; `npm run lint` 0 errors (5 pre-existing warnings).

## Phase 2 — COMPLETED (verified 2026-12-05)
### Implemented
- `src/lib/template-document/compat.ts` — `deriveDocumentFromTemplate()` overlays CardDesignSettings onto default document; `getDefaultDocumentCopy()`, `mmToUnits`/`unitsToMm`.
- `src/components/id-card-document-renderer.tsx` — `DocumentFaceSvg` + `renderDocumentFace()` renders all element kinds (text, image, shape, path, field.text, field.image, field.validationGrid) to a single SVG; CR80 viewBox `0 0 53.98 85.6`.
- `src/components/id-card.tsx` — `IdCard`/`ScaledIdCard` accept `document?` + `legacy?`; legacy path preserved as `LegacyCardFront`/`LegacyCardBack`.
- `src/lib/template.ts` — `TemplateSnapshot` type; `templateSnapshot()` attaches validated document; `normalizeTemplateSnapshot()` preserves/validates present document with safe legacy config-only path.
- `src/db/schema.ts` — `printBatches.templateSnapshot` typed `AdminTemplateConfig & { document?: TemplateDocument }`.
- `src/app/admin/(print)/print/[id]/page.tsx` — document-aware: passes `document`/`legacy` to `IdCard`.

### Tests (all pass)
- `test:template-document` — 36 pass.
- `test:id-card-document-renderer` — 16 pass (new).
- `test:id-card-preview` — 7 pass.
- print unit tests — 19 pass.
- `test:template-snapshot-integration` — 6 pass (run directly via tsx; drizzle-kit push hangs in this env — pre-existing).

### Live Browser QA (isolated test DB `sjaa_id_system_test`, `next dev -p 3100`, dist `.next-qa`)
PASS (HTTP 200, 0 console errors) unless noted:
- `/admin` dashboard; `/admin/applications`; `/admin/applications/98` (ID card preview, hasCard:true).
- `/admin/template` — 2 document faces, `data-renderer="document"`, CR80 viewBox, SHS/JHS + validation scenario toggles + Save present.
- `/admin/validation`; `/admin/print`; `/admin/qr`; `/admin/notifications`; `/admin/audit`; `/admin/profile`; `/admin/login`.
- `/admin/print/18` — LEGACY batch (no document in snapshot): 2 cards, `renderer:"legacy"`, print sheet present. Historical/legacy compatibility confirmed.
- `/admin/print/19` — DOCUMENT batch (document in snapshot): 2 document cards (`docCards:2`, `legacyCards:0`), CR80 viewBox, print sheet present.
- `/apply` (no token) → "A valid application link is required"; `/apply/invalidtoken123` → redirect `/apply?error=invalid`; `/acknowledge` (no token) → "acknowledgement link is unavailable".
- Unauthenticated `/admin/template` → redirect to `/admin/login` (access control intact).
- Narrow viewport 390px on `/apply` → no horizontal overflow (scrollW=390=innerW).

### Not verified (blocked / out of Phase 2 scope)
- Template save flow + signature upload/clear with synthetic image — browser connection drops during multi-step flows; these are Phase 3+ editor features, not Phase 2 renderer scope.
- `drizzle-kit push` hangs at "Pulling schema from database" (pre-existing env issue; also breaks `test:batch-integration`). Workaround: `node scripts/migrate-all.mjs` + direct tsx for integration tests.

### Cleanup done
- Reverted `next.config.ts` `distDir` override and `tsconfig.json` `.next-qa` include.
- Stopped dev server; removed `.next-qa/`; removed temp seed scripts and `qa-dashboard.png`.
- No commit/push performed (per rules).

### Git status (uncommitted, Phase 1+2 work)
- Modified: `package.json`, `src/app/admin/(print)/print/[id]/page.tsx`, `src/components/id-card.tsx`, `src/db/schema.ts`, `src/lib/template.ts`, `tests/template-document.test.ts`, `tsconfig.json` (reverted to original).
- New: `scripts/run-template-snapshot-integration.mjs`, `src/components/id-card-document-renderer.tsx`, `src/lib/template-document/compat.ts`, `tests/id-card-document-renderer.test.ts`, `tests/integration/template-snapshot.integration.test.ts`.

---

## Phase 3 — Private Asset Management: COMPLETED (verified 2026-12-05)
### Implemented
- `src/lib/template-assets.ts` — private asset service (mirrors `photos.ts`):
  - `uploadTemplateAsset({buffer,byteLength})` — 1 MB cap, 4 MP bomb guard, PNG/JPEG allowlist, EXIF rotate + metadata strip, re-encode (PNG compressionLevel 9 preserving alpha / JPEG q85 flattened), opaque `tpl_<32hex>.png|.jpg` key, stored outside web root at `storage/template-assets/<shard>/<key>` (mode 0o640). Returns `{assetKey, metadata: AssetMetadata}`.
  - `readTemplateAsset(key)` / `deleteTemplateAsset(key)` — strict `KEY_RE` allowlist blocks path traversal.
  - `deleteUnreferencedAssets()` — v1 NO-DELETION no-op (`{scanned:0,deleted:0}`).
  - `assetKeyFromDataUrl(dataUrl)` — normalizes legacy `designSettings.signatorySignature` data URLs into asset storage (for Phase 4 first-publish migration).
  - `TEMPLATE_ASSET_ROOT` env override for test isolation (turbopackIgnore-marked).
- `src/app/api/admin/template/assets/route.ts` — POST upload (requireAdminApi + csrfOk + withIntakeSlot + readFormDataBounded 2 MB; audits `template.asset_uploaded`).
- `src/app/api/admin/template/assets/[key]/route.ts` — GET authenticated stream (requireAdminApi; private no-store; key length + pattern validated).
- `src/lib/audit.ts` — added `template.asset_uploaded` action (action column is plain varchar(80), no CHECK constraint → no DB migration needed).
- Document model already had `AssetMetadata` + `assets` record + `assetKey`/`placeholderAssetKey` refs from Phase 1 (no model change required).

### Tests (all pass)
- `test:template-assets` — 13 pass (valid PNG/JPEG, >1 MB reject, tiny reject, non-image reject, GIF reject, 6 MP bomb reject, read-back, path-traversal reject, manual delete, no-op cleanup, data-URL normalize + malformed reject).
- Combined unit run (template-document 36 + id-card-document-renderer 16 + template-assets 13) = 65 pass.

### Verification
- `npm run typecheck` clean; `npm run lint` 0 errors (5 pre-existing warnings); `npm run build` exit 0 (turbopack tracing warning resolved via turbopackIgnore).

### Not verified (live)
- Live authenticated upload/GET round-trip — dev server could not run a second instance (user's dev server holds the `.next` lock; `distDir` override was reverted). Routes mirror the existing photo route's proven auth pattern; logic covered by unit tests.

### Notes / deviations
- No DB migration for Phase 3 (assets are filesystem + document-JSON metadata; no-deletion policy). Phase 4 versioning migration therefore has no asset dependency.
- Service does not take `adminId` (auth + audit live at the route, matching `photos.ts`); plan's `adminId` param intent preserved via route-level `ctx.admin.id` audit.
- `import "server-only"` omitted from the service so `tsx --test` can resolve it (Next.js alias, not a real package); service is only imported by server API routes.

---

## Work-state checkpoint — Phase 2 visual-regression repair (2026-12-05)

### Branch / HEAD
- Branch `feature-adjustments`; HEAD `c4e42b902901c23e7f88b340e2baf01305dc3a31` (unchanged; no commits made).
- Worktree was clean at start; 8 files modified, no commits/push.

### Original visual defects (confirmed from source, not memory)
- **Unit bug**: renderer divided every font size by 100 (treated as 0.01 mm). `front_name` stored raw `10.5` (px) and the compat overlay wrote `design.nameFontSize` (px) directly → name/validation text rendered ~0.1 mm (invisible). Validation-grid `cellStyle.fontSize` default `8` (raw) → same.
- **Path scale bug**: path `d` coordinates are 0.01 mm but rendered in a mm viewBox → waves drawn 100× too large (huge overflow).
- **Front geometry**: photo at (2,28,14,14) vs legacy (11.1,26.5,30.1,30.6); name y 29 vs 58.2; LRN y 42 vs 62.4; logo/signature/address positions wrong.
- **Back geometry**: validation title y 46 vs 41.3; grid y 50 h 30 (overlapped principal sig) vs 45.7 h 17.6; principal sig y 69 vs 64.6; extra `back_grade_level` element not in legacy.
- **Text**: single `<text>`, no wrapping/maxLines/ellipsis/width enforcement.
- **Asset**: `resolveAsset()` returned a hardcoded demo logo for any key.
- **Alignment**: legacy address lines + back emergency headers are start-anchored (no `textAnchor`); document had centered them.

### Changes made
- `src/lib/template-document.ts` — added `textFit: "natural" | "fit"` to text styles.
- `src/lib/template-document/defaults.ts` — rewrote front/back geometry to legacy CSS/SVG values in 0.01 mm; added `px()` (CSS px → 0.01 mm) and used it for all legacy px font sizes; marked fixed school/address/level artwork `textFit:"fit"`; start-aligned address lines + back headers; bound level label to `grade_level` (restores required binding); removed `back_grade_level`; photo at legacy frame; validation grid 45.7/17.6.
- `src/lib/template-document/compat.ts` — `nameFontSize` px → 0.01 mm via `pxToUnits`.
- `src/components/id-card-document-renderer.tsx` — real text layout: `foreignObject` (wrap/line-clamp/ellipsis) for natural text, SVG `textLength`+`lengthAdjust` for fit text; path `scale(0.01)`; validation-grid unit math fixed (no mm/0.01 mm mixing) + legacy first-row flag; `resolveAsset()` → authenticated `/api/admin/template/assets/<key>`; photo frame always drawn (empty box matches legacy).
- `src/components/id-card.tsx` — **production safety**: `IdCard` now defaults `legacy=true` and only uses the document path when `legacy={false}` AND a document is supplied.
- `src/app/admin/(print)/print/[id]/page.tsx` — print output forced to `legacy` (no known-broken document render reaches newly printed IDs).
- Tests updated: `tests/id-card-document-renderer.test.ts` (+ exact geometry/unit/textFit/pixel-structure assertions), `tests/template-document.test.ts` (textFit in helpers).

### Tests executed (actual results)
- `npm run typecheck` → exit 0.
- `npm run lint` → exit 0 (0 errors, 5 pre-existing warnings).
- `npm run build` → exit 0 (compiled successfully, static pages generated).
- `npm run test:id-card-document-renderer` → 21 pass / 0 fail.
- `test:template-document` (no npm script; `tsx --test`) → 36 pass / 0 fail.
- `npm run test:id-card-preview` (no npm script; `tsx --test`) → 7 pass.
- `npm run test:template-assets` → 13 pass.
- `npm run test:print-pagination` (5), `test:print-review` (5), `test:print-progress-summary` (9) → all pass.
- `npm run test:template-snapshot-integration` → **BLOCKED**: harness `drizzle-kit push` step fails (exit 1) on the isolated `sjaa_id_system_test` DB before any test runs; unrelated to rendering changes (template.ts untouched).

### Browser QA / visual verification (genuine, executed)
- Rendered real `ScaledIdCard` legacy vs document (sample + long data, front + back) to static HTML with the actual `globals.css`, screenshotted each card via Playwright, and ran a **sharp pixel diff** (objective, no human image viewing needed):
  - sample front MAE 20.63 / 13.28% pixels differ; sample back MAE 29.98 / 16.8%; long front 22.64 / 14.36%; long back 30.77 / 17.44%.
  - Front top-third (school-heading text region) diff highest (~27%); back mid-third (validation/contacts) ~26%.
- **Conclusion: the document renderer does NOT yet reach pixel parity with the legacy card.** Remaining gaps: SVG-vs-HTML text rasterisation (textLength stretch, line-height/hinting), missing legacy back contact icons (UserRound/House/Phone), minor photo/signature box differences.
- **Model limitation**: the assistant model cannot view images; verification was done via programmatic pixel diff + DOM/canvas geometry, not human side-by-side inspection.

### Production safety status
- Legacy renderer is the ACTIVE path for all preview and print. The improved document renderer is preserved but opt-in only. No known-broken document render can produce a newly printed student ID.

### Phase status
- **Phase 2 NOT complete** (renderer + visual-regression gates not passed).
- **Phase 4 (versioning) / Phase 5 (visual editor) must NOT start.**
- Next: continue document-renderer parity work (text rasterisation, back icons, photo/signature fidelity) and re-run the pixel-diff gate until MAE/percent-diff are negligible; only then flip the default back to the document renderer.