import "dotenv/config";
import { pool } from "../src/db";

type ColumnRow = { table_name: string; column_name: string };
type ConstraintRow = { constraint_name: string };

async function main() {
  const [rows] = await pool.query(
    `SELECT TABLE_NAME AS table_name, COLUMN_NAME AS column_name
     FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE()
       AND (
         (TABLE_NAME = 'student_term_validations'
          AND COLUMN_NAME IN ('source', 'physical_validated_on'))
         OR
         (TABLE_NAME = 'print_batch_items' AND COLUMN_NAME = 'card_snapshot')
       )`,
  );
  if (!Array.isArray(rows)) throw new Error("Could not inspect validation and print snapshot columns.");
  const existing = new Set(
    (rows as ColumnRow[]).map((row) => `${row.table_name}.${row.column_name}`),
  );

  if (!existing.has("student_term_validations.source")) {
    await pool.query(
      `ALTER TABLE student_term_validations
       ADD COLUMN source ENUM('digital', 'physical_id_stamp') NOT NULL DEFAULT 'digital'`,
    );
    console.log("Added validation source provenance.");
  }
  if (!existing.has("student_term_validations.physical_validated_on")) {
    await pool.query(
      `ALTER TABLE student_term_validations
       ADD COLUMN physical_validated_on DATE NULL`,
    );
    console.log("Added optional original physical-validation date.");
  }
  if (!existing.has("print_batch_items.card_snapshot")) {
    await pool.query(
      `ALTER TABLE print_batch_items
       ADD COLUMN card_snapshot JSON NULL`,
    );
    console.log("Added per-card print snapshots.");
  }

  const [constraints] = await pool.query(
    `SELECT CONSTRAINT_NAME AS constraint_name
     FROM information_schema.TABLE_CONSTRAINTS
     WHERE TABLE_SCHEMA = DATABASE()
       AND TABLE_NAME = 'student_term_validations'
       AND CONSTRAINT_NAME = 'student_term_validations_provenance_check'
       AND CONSTRAINT_TYPE = 'CHECK'`,
  );
  if (!Array.isArray(constraints)) throw new Error("Could not inspect validation provenance constraints.");
  if ((constraints as ConstraintRow[]).length === 0) {
    await pool.query(
      `ALTER TABLE student_term_validations
       ADD CONSTRAINT student_term_validations_provenance_check
       CHECK (
         source <> 'physical_id_stamp'
         OR CHAR_LENGTH(REGEXP_REPLACE(COALESCE(reason, ''), '[[:space:]]', '')) >= 8
       )`,
    );
    console.log("Added the historical validation note constraint.");
  }

  await pool.query(
    `UPDATE print_batch_items
     SET card_snapshot = JSON_OBJECT('version', 0, 'legacyOutput', TRUE)
     WHERE card_snapshot IS NULL`,
  );
  console.log("Preserved legacy validation-grid appearance for existing print items.");
}

main()
  .catch((error) => {
    console.error(
      "Validation card snapshot migration failed:",
      error instanceof Error ? error.message : error,
    );
    process.exitCode = 1;
  })
  .finally(async () => {
    await pool.end();
  });
