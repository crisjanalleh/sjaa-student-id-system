import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { eq } from "drizzle-orm";
import { db, pool } from "@/db";
import { printBatches } from "@/db/schema";
import {
  normalizeTemplateSnapshot,
  templateSnapshot,
  type TemplateRow,
} from "@/lib/template";
import { getDefaultTemplateDocument } from "@/lib/template-document/defaults";
import { validateTemplateDocument } from "@/lib/template-document";
import { DEFAULT_CARD_DESIGN } from "@/lib/card-design";

const testUrl = process.env.TEST_DATABASE_URL;
if (!testUrl) {
  throw new Error("TEST_DATABASE_URL is required and must point to a local database ending in '_test'.");
}
if (process.env.DATABASE_URL !== testUrl) {
  throw new Error("DATABASE_URL must equal TEST_DATABASE_URL before database modules are imported.");
}
const parsedTestUrl = new URL(testUrl);
const normalizedHost = parsedTestUrl.hostname.replace(/^\[|\]$/g, "").toLowerCase();
if (
  parsedTestUrl.protocol !== "mysql:" ||
  !["localhost", "127.0.0.1", "::1"].includes(normalizedHost) ||
  !decodeURIComponent(parsedTestUrl.pathname.slice(1)).endsWith("_test")
) {
  throw new Error("Refusing to run template-snapshot integration tests against a non-local test database.");
}

const fixtureTag = randomUUID().replaceAll("-", "").slice(0, 10);
const batchIds: number[] = [];

function makeTemplateRow(overrides: Partial<TemplateRow> = {}): TemplateRow {
  return {
    id: 1,
    singletonGuard: 1,
    version: 1,
    documentSchemaVersion: 1,
    schoolYear: "2026-2027",
    orientation: "portrait",
    showTrackStrand: true,
    showEmergencyContact: true,
    signatoryName: "Dr. Ana Reyes",
    signatoryTitle: "School Principal",
    designSettings: { ...DEFAULT_CARD_DESIGN },
    updatedByAdminId: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  } as TemplateRow;
}

before(async () => {
  // No shared fixtures required; each test cleans up its own batch rows.
});

after(async () => {
  for (const id of batchIds) {
    await db.delete(printBatches).where(eq(printBatches.id, id));
  }
  await pool.end();
});

test("templateSnapshot attaches a validated document", () => {
  const snapshot = templateSnapshot(makeTemplateRow());
  assert.ok(snapshot.document, "snapshot must include a document");
  const validated = validateTemplateDocument(snapshot.document);
  assert.equal(validated.schemaVersion, 1);
  assert.equal(validated.canvas.width, 5398);
});

test("new snapshot with a document round-trips through normalizeTemplateSnapshot", async () => {
  const snapshot = templateSnapshot(makeTemplateRow({ signatoryName: "Original Principal" }));
  const [batch] = await db
    .insert(printBatches)
    .values({
      batchCode: `DOC-${fixtureTag}`,
      createdByAdminId: null,
      templateVersion: 1,
      templateSnapshot: snapshot,
      cardCount: 0,
    })
    .$returningId();
  batchIds.push(batch.id);

  const [persisted] = await db
    .select()
    .from(printBatches)
    .where(eq(printBatches.id, batch.id))
    .limit(1);

  // JSON round-trip through the DB column preserves the document.
  const normalized = normalizeTemplateSnapshot(persisted.templateSnapshot);
  assert.ok(normalized.document, "document must survive persistence");
  // The document preserves the signatory_name binding (resolution is at render time).
  const backBindings = normalized.document!.faces.back.elements
    .filter((e) => e.kind === "field.text")
    .map((e) => (e as { fieldId: string }).fieldId);
  assert.ok(backBindings.includes("signatory_name"));
});

test("legacy snapshot without a document normalizes to config-only", () => {
  const legacy = {
    schoolYear: "2025-2026",
    orientation: "portrait" as const,
    showTrackStrand: true,
    showEmergencyContact: true,
    signatoryName: "Legacy Principal",
    signatoryTitle: "School Principal",
    designSettings: { ...DEFAULT_CARD_DESIGN },
    documentSchemaVersion: 1,
  };
  const normalized = normalizeTemplateSnapshot(legacy);
  assert.equal(normalized.document, undefined);
  assert.equal(normalized.signatoryName, "Legacy Principal");
  assert.equal(normalized.schoolYear, "2025-2026");
});

test("invalid persisted document fails closed with an explicit error", () => {
  const bad = {
    schoolYear: "2026-2027",
    orientation: "portrait" as const,
    showTrackStrand: true,
    showEmergencyContact: true,
    signatoryName: "X",
    signatoryTitle: "Y",
    designSettings: { ...DEFAULT_CARD_DESIGN },
    documentSchemaVersion: 1,
    document: { schemaVersion: 1, canvas: { width: 1 }, faces: {} },
  };
  assert.throws(() => normalizeTemplateSnapshot(bad), /invalid document/);
});

test("historical batch isolation after active config change", () => {
  // The frozen snapshot document is independent of any later active config.
  // The document records the signatory_name *binding*; the resolved value comes
  // from the frozen config at render time, so isolation is about the pair.
  const frozen = templateSnapshot(makeTemplateRow({ signatoryName: "Frozen Principal" }));
  const frozenDoc = frozen.document!;
  const frozenBackBindings = frozenDoc.faces.back.elements
    .filter((e) => e.kind === "field.text")
    .map((e) => (e as { fieldId: string }).fieldId);
  assert.ok(frozenBackBindings.includes("signatory_name"));
  assert.equal(frozen.signatoryName, "Frozen Principal");

  // Deriving from a changed active config produces a different frozen config.
  const changed = templateSnapshot(makeTemplateRow({ signatoryName: "Changed Principal" }));
  assert.equal(changed.signatoryName, "Changed Principal");
  // The frozen snapshot's config is unchanged by the later active change.
  assert.equal(frozen.signatoryName, "Frozen Principal");
  assert.notEqual(frozen.signatoryName, changed.signatoryName);
});

test("default document is valid and within canvas bounds", () => {
  const doc = getDefaultTemplateDocument();
  assert.doesNotThrow(() => validateTemplateDocument(doc));
});