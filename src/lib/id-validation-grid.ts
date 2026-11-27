import type { CardValidationSnapshot } from "@/db/schema";
import { normalizeSchoolYear, validationYearsFor } from "@/lib/school-year";

export type ValidationGridRow = {
  schoolYear: string;
  label: string;
  firstSemester: boolean;
  secondSemester: boolean;
};

export function isSeniorHigh(gradeLevel: string): boolean {
  return /^grade\s*(11|12)$/i.test(gradeLevel.trim());
}

export function validationGridFor(
  issueSchoolYear: string,
  gradeLevel: string,
  validations: readonly CardValidationSnapshot[],
): { rows: ValidationGridRow[]; outOfRange: CardValidationSnapshot[] } {
  const rows = validationYearsFor(issueSchoolYear, isSeniorHigh(gradeLevel) ? 2 : 4)
    .map((label) => {
      const schoolYear = normalizeSchoolYear(label);
      if (!schoolYear) throw new Error(`Invalid school-year row generated for ID card: ${label}`);
      return { schoolYear, label, firstSemester: false, secondSemester: false };
    });
  const rowBySchoolYear = new Map(rows.map((row) => [row.schoolYear, row]));
  const outOfRange: CardValidationSnapshot[] = [];

  for (const validation of validations) {
    const schoolYear = normalizeSchoolYear(validation.schoolYear);
    const row = schoolYear ? rowBySchoolYear.get(schoolYear) : undefined;
    if (!row) {
      outOfRange.push(validation);
      continue;
    }
    if (validation.status !== "validated") continue;
    if (validation.semester === "first") row.firstSemester = true;
    else row.secondSemester = true;
  }

  return { rows, outOfRange };
}
