import "server-only";
import { asc, sql } from "drizzle-orm";
import { db } from "@/db";
import {
  idTemplateConfig,
  type AdminTemplateConfig,
} from "@/db/schema";
import { normalizeCardDesign, normalizeTemplateDocument } from "@/lib/card-design";
import { currentSchoolYear, resolveSchoolYear } from "@/lib/school-year";
import type { TemplateDocument } from "@/lib/template-document";

export type TemplateRow = typeof idTemplateConfig.$inferSelect;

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

export function templateSnapshot(row: TemplateRow): AdminTemplateConfig & { document?: TemplateDocument } {
  return {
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
}

export function normalizeTemplateSnapshot(snapshot: unknown): AdminTemplateConfig {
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

  return {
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
}
