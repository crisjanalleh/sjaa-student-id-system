import "server-only";
import { asc, sql } from "drizzle-orm";
import { db } from "@/db";
import {
  idTemplateConfig,
  type AdminTemplateConfig,
} from "@/db/schema";
import { normalizeCardDesign, normalizeTemplateDocument } from "@/lib/card-design";
import { deriveDocumentFromTemplate } from "@/lib/template-document/compat";
import { currentSchoolYear, resolveSchoolYear } from "@/lib/school-year";
import { safeValidateTemplateDocument, type TemplateDocument } from "@/lib/template-document";

export type TemplateRow = typeof idTemplateConfig.$inferSelect;

/** A template snapshot may carry the full validated document for new batches. */
export type TemplateSnapshot = AdminTemplateConfig & { document?: TemplateDocument };

type Executor = Pick<typeof db, "select" | "insert">;

export function defaultSchoolYear(now = new Date()): string {
  return currentSchoolYear(now);
}

export async function getTemplateConfig(executor: Executor = db): Promise<TemplateRow> {
  const rows = await executor
    .select()
    .from(idTemplateConfig)
    .orderBy(asc(idTemplateConfig.id))
    .limit(1);
  if (rows[0]) return rows[0];

  await initializeTemplateConfig(executor);
  const created = await executor
    .select()
    .from(idTemplateConfig)
    .orderBy(asc(idTemplateConfig.id))
    .for("update")
    .limit(1);
  if (!created[0]) {
    throw new Error("Template configuration initialization completed without a canonical row.");
  }
  return created[0];
}

async function initializeTemplateConfig(executor: Executor): Promise<void> {
  await executor
    .insert(idTemplateConfig)
    .values({
      version: 1,
      documentSchemaVersion: 1,
      schoolYear: defaultSchoolYear(),
      orientation: "portrait" as const,
      showTrackStrand: true,
      showEmergencyContact: true,
      signatoryName: "",
      signatoryTitle: "School Principal",
    })
    .onDuplicateKeyUpdate({ set: { id: sql`id` } });
}

export async function getTemplateConfigForUpdate(executor: Executor): Promise<TemplateRow> {
  await initializeTemplateConfig(executor);
  const rows = await executor
    .select()
    .from(idTemplateConfig)
    .orderBy(asc(idTemplateConfig.id))
    .for("update")
    .limit(1);
  if (!rows[0]) {
    throw new Error("Template configuration initialization completed without a canonical row.");
  }
  return rows[0];
}

export function templateSnapshot(row: TemplateRow): TemplateSnapshot {
  const config: AdminTemplateConfig = {
    // Freeze "auto" into a concrete year so reprinting an old batch never changes its validity years.
    schoolYear: resolveSchoolYear(row.schoolYear),
    orientation: "portrait" as const,
    showTrackStrand: row.showTrackStrand,
    showEmergencyContact: row.showEmergencyContact,
    signatoryName: row.signatoryName,
    signatoryTitle: row.signatoryTitle,
    designSettings: normalizeCardDesign(row.designSettings),
    documentSchemaVersion: row.documentSchemaVersion,
  };
  // Derive the applicable document from the canonical default plus the current
  // active configuration and validate it before freezing it into the snapshot.
  const document = deriveDocumentFromTemplate(config);
  return { ...config, document };
}

/**
 * Normalizes a persisted template snapshot.
 *
 * - When the snapshot contains a `document`, it is validated and preserved.
 * - When it does not (legacy batches), a safe config-only normalization is
 *   returned and no document is invented, so the legacy renderer is used.
 * - An invalid present document is surfaced explicitly rather than silently
 *   dropped, so corrupted persisted data is never mistaken for a legacy batch.
 */
export function normalizeTemplateSnapshot(snapshot: unknown): TemplateSnapshot {
  let value: unknown = snapshot;
  if (typeof value === "string") {
    try {
      value = JSON.parse(value);
    } catch {
      value = null;
    }
  }

  const record =
    typeof value === "object" && value !== null
      ? (value as Record<string, unknown>)
      : {};
  const schoolYear =
    typeof record.schoolYear === "string" ? record.schoolYear : defaultSchoolYear();

  const config: AdminTemplateConfig = {
    schoolYear,
    orientation: "portrait",
    showTrackStrand: record.showTrackStrand !== false,
    showEmergencyContact: record.showEmergencyContact !== false,
    signatoryName: typeof record.signatoryName === "string" ? record.signatoryName : "",
    signatoryTitle:
      typeof record.signatoryTitle === "string" ? record.signatoryTitle : "School Principal",
    designSettings: normalizeCardDesign(record.designSettings),
    documentSchemaVersion: typeof record.documentSchemaVersion === "number" ? record.documentSchemaVersion : 1,
  };

  if (record.document === undefined || record.document === null) {
    // Legacy snapshot without a document: config-only, legacy renderer path.
    return config;
  }

  const validated = safeValidateTemplateDocument(record.document);
  if (!validated.success) {
    // A present-but-invalid document is a data integrity problem, not a legacy
    // batch. Fail closed with an explicit error instead of silently dropping it.
    throw new Error(
      `Persisted template snapshot contains an invalid document: ${validated.error.issues
        .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
        .join("; ")}`
    );
  }
  return { ...config, document: validated.data };
}

/**
 * Config-only normalization that never returns a document. Used by callers that
 * only need the legacy configuration (e.g. preview revision computation) and
 * must not be affected by document presence.
 */
export function normalizeTemplateConfig(snapshot: unknown): AdminTemplateConfig {
  const { document: _document, ...config } = normalizeTemplateSnapshot(snapshot);
  return config;
}
