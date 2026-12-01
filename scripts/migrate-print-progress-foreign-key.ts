import "dotenv/config";
import { pool } from "../src/db";

type TableRow = { table_name: string };
type ForeignKeyRow = {
  constraint_name: string;
  column_name: string;
  referenced_table_name: string;
  referenced_column_name: string;
  delete_rule: string;
};
type CountRow = { orphan_count: number | string };

const TABLE_NAME = "print_item_progress";
const PARENT_TABLE = "print_batch_items";
const CONSTRAINT_NAME = "print_item_progress_item_fk";

function isExpectedForeignKey(row: ForeignKeyRow): boolean {
  return (
    row.constraint_name === CONSTRAINT_NAME &&
    row.column_name === "batch_item_id" &&
    row.referenced_table_name === PARENT_TABLE &&
    row.referenced_column_name === "id" &&
    row.delete_rule.toUpperCase() === "CASCADE"
  );
}

async function main() {
  const [tables] = await pool.query(
    `SELECT TABLE_NAME AS table_name
     FROM information_schema.TABLES
     WHERE TABLE_SCHEMA = DATABASE()
       AND TABLE_NAME IN (?, ?)`,
    [TABLE_NAME, PARENT_TABLE],
  );
  if (!Array.isArray(tables)) throw new Error("Could not inspect print progress tables.");
  const existingTables = new Set((tables as TableRow[]).map((row) => row.table_name));
  if (!existingTables.has(TABLE_NAME)) {
    console.log("Print progress table is not installed; skipped its foreign-key migration.");
    return;
  }
  if (!existingTables.has(PARENT_TABLE)) {
    throw new Error(`Cannot repair ${TABLE_NAME}: required parent table ${PARENT_TABLE} is missing.`);
  }

  const [foreignKeys] = await pool.query(
    `SELECT
       k.CONSTRAINT_NAME AS constraint_name,
       k.COLUMN_NAME AS column_name,
       k.REFERENCED_TABLE_NAME AS referenced_table_name,
       k.REFERENCED_COLUMN_NAME AS referenced_column_name,
       r.DELETE_RULE AS delete_rule
     FROM information_schema.KEY_COLUMN_USAGE k
     JOIN information_schema.REFERENTIAL_CONSTRAINTS r
       ON r.CONSTRAINT_SCHEMA = k.CONSTRAINT_SCHEMA
      AND r.CONSTRAINT_NAME = k.CONSTRAINT_NAME
      AND r.TABLE_NAME = k.TABLE_NAME
     WHERE k.TABLE_SCHEMA = DATABASE()
       AND k.TABLE_NAME = ?
       AND k.REFERENCED_TABLE_NAME IS NOT NULL`,
    [TABLE_NAME],
  );
  if (!Array.isArray(foreignKeys)) throw new Error("Could not inspect print progress foreign keys.");

  const rows = foreignKeys as ForeignKeyRow[];
  const named = rows.filter((row) => row.constraint_name === CONSTRAINT_NAME);
  if (named.length > 0) {
    if (named.length === 1 && isExpectedForeignKey(named[0])) {
      console.log("The print progress foreign key is already installed.");
      return;
    }
    throw new Error(
      `Constraint ${CONSTRAINT_NAME} exists with an unexpected definition; refusing to alter it automatically.`,
    );
  }

  const columnForeignKeys = rows.filter((row) => row.column_name === "batch_item_id");
  if (columnForeignKeys.length > 0) {
    throw new Error(
      "print_item_progress.batch_item_id already has a foreign key with a different name or definition; " +
        "resolve it before rerunning this migration.",
    );
  }

  const [orphans] = await pool.query(
    `SELECT COUNT(*) AS orphan_count
     FROM print_item_progress progress
     LEFT JOIN print_batch_items item ON item.id = progress.batch_item_id
     WHERE item.id IS NULL`,
  );
  if (!Array.isArray(orphans) || !(orphans as CountRow[])[0]) {
    throw new Error("Could not inspect orphaned print progress rows.");
  }
  const orphanCount = Number((orphans as CountRow[])[0].orphan_count);
  if (orphanCount > 0) {
    throw new Error(
      `Found ${orphanCount} orphaned print progress row(s). ` +
        "Review them manually; this migration will not delete or rewrite progress history.",
    );
  }

  await pool.query(
    `ALTER TABLE print_item_progress
     ADD CONSTRAINT print_item_progress_item_fk
     FOREIGN KEY (batch_item_id) REFERENCES print_batch_items(id) ON DELETE CASCADE`,
  );

  const [verified] = await pool.query(
    `SELECT
       k.CONSTRAINT_NAME AS constraint_name,
       k.COLUMN_NAME AS column_name,
       k.REFERENCED_TABLE_NAME AS referenced_table_name,
       k.REFERENCED_COLUMN_NAME AS referenced_column_name,
       r.DELETE_RULE AS delete_rule
     FROM information_schema.KEY_COLUMN_USAGE k
     JOIN information_schema.REFERENTIAL_CONSTRAINTS r
       ON r.CONSTRAINT_SCHEMA = k.CONSTRAINT_SCHEMA
      AND r.CONSTRAINT_NAME = k.CONSTRAINT_NAME
      AND r.TABLE_NAME = k.TABLE_NAME
     WHERE k.TABLE_SCHEMA = DATABASE()
       AND k.TABLE_NAME = ?
       AND k.CONSTRAINT_NAME = ?
       AND k.REFERENCED_TABLE_NAME IS NOT NULL`,
    [TABLE_NAME, CONSTRAINT_NAME],
  );
  if (!Array.isArray(verified) || (verified as ForeignKeyRow[]).length !== 1) {
    throw new Error(`Constraint ${CONSTRAINT_NAME} was not present after installation.`);
  }
  if (!isExpectedForeignKey((verified as ForeignKeyRow[])[0])) {
    throw new Error(`Constraint ${CONSTRAINT_NAME} does not match the required cascading relationship.`);
  }
  console.log("Installed and verified the print progress cascading foreign key.");
}

main()
  .catch((error) => {
    console.error(
      "Print progress foreign-key migration failed:",
      error instanceof Error ? error.message : error,
    );
    process.exitCode = 1;
  })
  .finally(async () => {
    await pool.end();
  });
