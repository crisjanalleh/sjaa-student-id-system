import "dotenv/config";
import { pool } from "../src/db";
import {
  isCorrectCheck,
  isSupportedCheck,
  validationReasonChecks,
} from "./validation-reason-check-definitions";

type TableRow = { table_name: string };
type CheckRow = { constraint_name: string; check_clause: string };
type CountRow = { invalid_count: number | string };

const TABLE_NAME = "student_term_validations";
const STATE_CONSTRAINT = "student_term_validations_state_check";
const PROVENANCE_CONSTRAINT = "student_term_validations_provenance_check";
const checks = validationReasonChecks;

async function readChecks(): Promise<Map<string, string>> {
  const [constraints] = await pool.query(
    `SELECT tc.CONSTRAINT_NAME AS constraint_name, cc.CHECK_CLAUSE AS check_clause
     FROM information_schema.TABLE_CONSTRAINTS tc
     JOIN information_schema.CHECK_CONSTRAINTS cc
       ON cc.CONSTRAINT_SCHEMA = tc.CONSTRAINT_SCHEMA
      AND cc.CONSTRAINT_NAME = tc.CONSTRAINT_NAME
     WHERE tc.TABLE_SCHEMA = DATABASE()
       AND tc.TABLE_NAME = ?
       AND tc.CONSTRAINT_NAME IN (?, ?)
       AND tc.CONSTRAINT_TYPE = 'CHECK'`,
    [TABLE_NAME, STATE_CONSTRAINT, PROVENANCE_CONSTRAINT],
  );
  if (!Array.isArray(constraints)) throw new Error("Could not inspect validation reason constraints.");
  return new Map(
    (constraints as CheckRow[]).map((row) => [row.constraint_name, row.check_clause]),
  );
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

  const existingChecks = await readChecks();
  for (const check of checks) {
    const current = existingChecks.get(check.name);
    if (current && !isSupportedCheck(check, current)) {
      throw new Error(
        `Constraint ${check.name} has an unexpected definition; refusing to replace it automatically.`,
      );
    }
  }

  const [invalidRows] = await pool.query(
    `SELECT COUNT(*) AS invalid_count
     FROM student_term_validations
     WHERE (status <> 'validated' OR source = 'physical_id_stamp')
       AND CHAR_LENGTH(REGEXP_REPLACE(COALESCE(reason, ''), '[[:space:]]', '')) < 8`,
  );
  if (!Array.isArray(invalidRows) || !(invalidRows as CountRow[])[0]) {
    throw new Error("Could not inspect existing validation reasons.");
  }
  const invalidCount = Number((invalidRows as CountRow[])[0].invalid_count);
  if (invalidCount > 0) {
    throw new Error(
      `Found ${invalidCount} validation record(s) with fewer than eight non-whitespace reason characters. ` +
        "Review and correct these records through the approved historical correction process, then rerun the migration.",
    );
  }

  if (
    checks.every((check) => {
      const current = existingChecks.get(check.name);
      return current && isCorrectCheck(check, current);
    })
  ) {
    console.log("The non-whitespace validation reason constraints are already installed.");
    return;
  }

  for (const check of checks) {
    const current = existingChecks.get(check.name);
    if (current && isCorrectCheck(check, current)) continue;
    if (current) {
      // MariaDB DDL implicitly commits; a rerun can complete after a partial constraint replacement.
      await pool.query(
        `ALTER TABLE ${TABLE_NAME} DROP CONSTRAINT ${check.name}`,
      );
    }
    await pool.query(
      `ALTER TABLE ${TABLE_NAME} ADD CONSTRAINT ${check.name} ${check.definition}`,
    );
  }

  const verifiedChecks = await readChecks();
  for (const check of checks) {
    const verified = verifiedChecks.get(check.name);
    if (!verified) throw new Error(`Constraint ${check.name} was not present after installation.`);
    if (!isCorrectCheck(check, verified)) {
      throw new Error(`Constraint ${check.name} does not match the required definition.`);
    }
  }
  console.log("Installed and verified the non-whitespace validation reason constraints.");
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
