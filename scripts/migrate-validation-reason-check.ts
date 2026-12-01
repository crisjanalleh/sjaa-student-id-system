import "dotenv/config";
import { pool } from "../src/db";

type TableRow = { table_name: string };
type CheckRow = { check_clause: string };
type CountRow = { invalid_count: number | string };

const TABLE_NAME = "student_term_validations";
const CONSTRAINT_NAME = "student_term_validations_state_check";
const CORRECT_CHECK =
  "((status = 'validated' AND validated_at IS NOT NULL AND validated_by_admin_id IS NOT NULL) OR " +
  "(status <> 'validated' AND validated_at IS NULL AND validated_by_admin_id IS NULL AND " +
  "COALESCE(CHAR_LENGTH(TRIM(reason)), 0) >= 8))";
const LEGACY_CHECK =
  "((status = 'validated' AND validated_at IS NOT NULL AND validated_by_admin_id IS NOT NULL) OR " +
  "(status <> 'validated' AND validated_at IS NULL AND validated_by_admin_id IS NULL AND " +
  "CHAR_LENGTH(TRIM(reason)) >= 8))";

function normalizeCheck(clause: string): string {
  return clause.toLowerCase().replace(/`/g, "").replace(/\s+/g, "");
}

async function main() {
  const [tables] = await pool.query(
    `SELECT TABLE_NAME AS table_name
     FROM information_schema.TABLES
     WHERE TABLE_SCHEMA = DATABASE()
       AND TABLE_NAME = ?`,
    [TABLE_NAME],
  );
  if (!Array.isArray(tables)) throw new Error("Could not inspect the validation table.");
  if ((tables as TableRow[]).length === 0) {
    console.log("Validation table is not installed; skipped the validation reason constraint migration.");
    return;
  }

  const [constraints] = await pool.query(
    `SELECT cc.CHECK_CLAUSE AS check_clause
     FROM information_schema.TABLE_CONSTRAINTS tc
     JOIN information_schema.CHECK_CONSTRAINTS cc
       ON cc.CONSTRAINT_SCHEMA = tc.CONSTRAINT_SCHEMA
      AND cc.CONSTRAINT_NAME = tc.CONSTRAINT_NAME
     WHERE tc.TABLE_SCHEMA = DATABASE()
       AND tc.TABLE_NAME = ?
       AND tc.CONSTRAINT_NAME = ?
       AND tc.CONSTRAINT_TYPE = 'CHECK'`,
    [TABLE_NAME, CONSTRAINT_NAME],
  );
  if (!Array.isArray(constraints)) throw new Error("Could not inspect the validation state constraint.");

  const existing = (constraints as CheckRow[])[0];
  if (existing) {
    const currentCheck = normalizeCheck(existing.check_clause);
    if (currentCheck === normalizeCheck(CORRECT_CHECK)) {
      console.log("The NULL-safe validation reason constraint is already installed.");
      return;
    }
    if (currentCheck !== normalizeCheck(LEGACY_CHECK)) {
      throw new Error(
        `Constraint ${CONSTRAINT_NAME} has an unexpected definition; refusing to replace it automatically.`,
      );
    }
  }

  const [invalidRows] = await pool.query(
    `SELECT COUNT(*) AS invalid_count
     FROM student_term_validations
     WHERE status <> 'validated'
       AND (reason IS NULL OR CHAR_LENGTH(TRIM(reason)) < 8)`,
  );
  if (!Array.isArray(invalidRows) || !(invalidRows as CountRow[])[0]) {
    throw new Error("Could not inspect existing validation reasons.");
  }
  const invalidCount = Number((invalidRows as CountRow[])[0].invalid_count);
  if (invalidCount > 0) {
    throw new Error(
      `Found ${invalidCount} non-validated validation record(s) with a NULL or short reason. ` +
        "Review and correct these records through the approved historical correction process, then rerun the migration.",
    );
  }

  if (existing) {
    // MariaDB DDL implicitly commits; a rerun can add the constraint if this drop succeeds but the add fails.
    await pool.query(
      `ALTER TABLE student_term_validations
       DROP CONSTRAINT student_term_validations_state_check`,
    );
  }
  await pool.query(
    `ALTER TABLE student_term_validations
     ADD CONSTRAINT student_term_validations_state_check CHECK (
       (status = 'validated' AND validated_at IS NOT NULL AND validated_by_admin_id IS NOT NULL)
       OR (status <> 'validated' AND validated_at IS NULL AND validated_by_admin_id IS NULL
         AND COALESCE(CHAR_LENGTH(TRIM(reason)), 0) >= 8)
     )`,
  );

  const [verified] = await pool.query(
    `SELECT cc.CHECK_CLAUSE AS check_clause
     FROM information_schema.TABLE_CONSTRAINTS tc
     JOIN information_schema.CHECK_CONSTRAINTS cc
       ON cc.CONSTRAINT_SCHEMA = tc.CONSTRAINT_SCHEMA
      AND cc.CONSTRAINT_NAME = tc.CONSTRAINT_NAME
     WHERE tc.TABLE_SCHEMA = DATABASE()
       AND tc.TABLE_NAME = ?
       AND tc.CONSTRAINT_NAME = ?
       AND tc.CONSTRAINT_TYPE = 'CHECK'`,
    [TABLE_NAME, CONSTRAINT_NAME],
  );
  if (!Array.isArray(verified) || !(verified as CheckRow[])[0]) {
    throw new Error(`Constraint ${CONSTRAINT_NAME} was not present after installation.`);
  }
  if (normalizeCheck((verified as CheckRow[])[0].check_clause) !== normalizeCheck(CORRECT_CHECK)) {
    throw new Error(`Constraint ${CONSTRAINT_NAME} does not match the required NULL-safe definition.`);
  }
  console.log("Installed and verified the NULL-safe validation reason constraint.");
}

main()
  .catch((error) => {
    console.error(
      "Validation reason constraint migration failed:",
      error instanceof Error ? error.message : error,
    );
    process.exitCode = 1;
  })
  .finally(async () => {
    await pool.end();
  });
