const CURRENT_REASON =
  "CHAR_LENGTH(REGEXP_REPLACE(COALESCE(reason, ''), '[[:space:]]', '')) >= 8";
const CURRENT_STATE =
  "((status = 'validated' AND validated_at IS NOT NULL AND validated_by_admin_id IS NOT NULL) OR " +
  `(status <> 'validated' AND validated_at IS NULL AND validated_by_admin_id IS NULL AND ${CURRENT_REASON}))`;
const CURRENT_PROVENANCE =
  `source <> 'physical_id_stamp' OR ${CURRENT_REASON}`;
const PREVIOUS_STATE =
  "((status = 'validated' AND validated_at IS NOT NULL AND validated_by_admin_id IS NOT NULL) OR " +
  "(status <> 'validated' AND validated_at IS NULL AND validated_by_admin_id IS NULL AND " +
  "COALESCE(CHAR_LENGTH(TRIM(reason)), 0) >= 8))";
const LEGACY_STATE =
  "((status = 'validated' AND validated_at IS NOT NULL AND validated_by_admin_id IS NOT NULL) OR " +
  "(status <> 'validated' AND validated_at IS NULL AND validated_by_admin_id IS NULL AND " +
  "CHAR_LENGTH(TRIM(reason)) >= 8))";
const PREVIOUS_PROVENANCE =
  "source <> 'physical_id_stamp' OR COALESCE(CHAR_LENGTH(TRIM(reason)), 0) >= 8";
const LEGACY_PROVENANCE =
  "source <> 'physical_id_stamp' OR CHAR_LENGTH(TRIM(reason)) >= 8";

const MARIADB_CURRENT_STATE =
  "`status` = 'validated' and `validated_at` is not null and `validated_by_admin_id` is not null or " +
  "`status` <> 'validated' and `validated_at` is null and `validated_by_admin_id` is null and " +
  "char_length(regexp_replace(coalesce(`reason`,''),'[[:space:]]','')) >= 8";
const MARIADB_PREVIOUS_STATE =
  "`status` = 'validated' and `validated_at` is not null and `validated_by_admin_id` is not null or " +
  "`status` <> 'validated' and `validated_at` is null and `validated_by_admin_id` is null and " +
  "coalesce(char_length(trim(`reason`)),0) >= 8";
const MARIADB_LEGACY_STATE =
  "`status` = 'validated' and `validated_at` is not null and `validated_by_admin_id` is not null or " +
  "`status` <> 'validated' and `validated_at` is null and `validated_by_admin_id` is null and " +
  "char_length(trim(`reason`)) >= 8";
const MARIADB_CURRENT_PROVENANCE =
  "`source` <> 'physical_id_stamp' or char_length(regexp_replace(coalesce(`reason`,''),'[[:space:]]','')) >= 8";
const MARIADB_PREVIOUS_PROVENANCE =
  "`source` <> 'physical_id_stamp' or coalesce(char_length(trim(`reason`)),0) >= 8";
const MARIADB_LEGACY_PROVENANCE =
  "`source` <> 'physical_id_stamp' or char_length(trim(`reason`)) >= 8";

export const validationReasonChecks = [
  {
    name: "student_term_validations_state_check",
    correct: [CURRENT_STATE, MARIADB_CURRENT_STATE],
    previous: [PREVIOUS_STATE, MARIADB_PREVIOUS_STATE, LEGACY_STATE, MARIADB_LEGACY_STATE],
    definition: `CHECK (
      (status = 'validated' AND validated_at IS NOT NULL AND validated_by_admin_id IS NOT NULL)
      OR (status <> 'validated' AND validated_at IS NULL AND validated_by_admin_id IS NULL
        AND ${CURRENT_REASON})
    )`,
  },
  {
    name: "student_term_validations_provenance_check",
    correct: [CURRENT_PROVENANCE, MARIADB_CURRENT_PROVENANCE],
    previous: [
      PREVIOUS_PROVENANCE,
      MARIADB_PREVIOUS_PROVENANCE,
      LEGACY_PROVENANCE,
      MARIADB_LEGACY_PROVENANCE,
    ],
    definition: `CHECK (
      source <> 'physical_id_stamp'
      OR ${CURRENT_REASON}
    )`,
  },
] as const;

export function normalizeCheck(clause: string): string {
  return clause.toLowerCase().replace(/`/g, "").replace(/\s+/g, "");
}

export function isCorrectCheck(
  check: (typeof validationReasonChecks)[number],
  clause: string,
): boolean {
  const normalized = normalizeCheck(clause);
  return check.correct.some((expected) => normalizeCheck(expected) === normalized);
}

export function isSupportedCheck(
  check: (typeof validationReasonChecks)[number],
  clause: string,
): boolean {
  return isCorrectCheck(check, clause) ||
    check.previous.some((expected) => normalizeCheck(expected) === normalizeCheck(clause));
}
