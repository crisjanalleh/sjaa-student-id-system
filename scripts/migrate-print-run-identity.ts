import "dotenv/config";
import { pool } from "../src/db";

type TableRow = { table_name: string };
type ColumnRow = {
  column_name: string;
  data_type: string;
  character_maximum_length: number | null;
  is_nullable: string;
};
type IndexRow = {
  index_name: string;
  non_unique: number;
  columns: string;
};
type ForeignKeyRow = {
  constraint_name: string;
  column_name: string;
  referenced_table_name: string;
  referenced_column_name: string;
  delete_rule: string;
};
type CountRow = { count: number | string };

async function main() {
  const [tableRows] = await pool.query(
    `SELECT TABLE_NAME AS table_name
     FROM information_schema.TABLES
     WHERE TABLE_SCHEMA = DATABASE()
       AND TABLE_NAME IN ('print_item_progress', 'print_batch_runs', 'print_batches')`,
  );
  if (!Array.isArray(tableRows)) throw new Error("Could not inspect print progress tables.");
  const tables = new Set((tableRows as TableRow[]).map((row) => row.table_name));
  if (!tables.has("print_item_progress")) {
    console.log("Print progress table is not installed; skipped print-run identity migration.");
    return;
  }
  if (!tables.has("print_batches")) {
    throw new Error("Cannot install print-run identity without the print_batches table.");
  }

  if (!tables.has("print_batch_runs")) {
    await pool.query(
      `CREATE TABLE print_batch_runs (
         batch_id INT NOT NULL PRIMARY KEY,
         run_id VARCHAR(36) NOT NULL,
         started_at DATETIME(3) NOT NULL,
         UNIQUE KEY print_batch_runs_run_uq (run_id),
         CONSTRAINT print_batch_runs_batch_fk
           FOREIGN KEY (batch_id) REFERENCES print_batches(id) ON DELETE CASCADE
       ) ENGINE=InnoDB`,
    );
  }

  const [runColumns] = await pool.query(
    `SELECT COLUMN_NAME AS column_name, DATA_TYPE AS data_type,
            CHARACTER_MAXIMUM_LENGTH AS character_maximum_length, IS_NULLABLE AS is_nullable
     FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE()
       AND TABLE_NAME = 'print_batch_runs'`,
  );
  if (!Array.isArray(runColumns)) throw new Error("Could not inspect print_batch_runs columns.");
  const runColumnMap = new Map((runColumns as ColumnRow[]).map((row) => [row.column_name, row]));
  const batchColumn = runColumnMap.get("batch_id");
  const runIdColumn = runColumnMap.get("run_id");
  const startedColumn = runColumnMap.get("started_at");
  if (
    !batchColumn ||
    batchColumn.data_type !== "int" ||
    batchColumn.is_nullable !== "NO" ||
    !runIdColumn ||
    runIdColumn.data_type !== "varchar" ||
    runIdColumn.character_maximum_length !== 36 ||
    runIdColumn.is_nullable !== "NO" ||
    !startedColumn ||
    startedColumn.data_type !== "datetime" ||
    startedColumn.is_nullable !== "NO"
  ) {
    throw new Error("print_batch_runs has an unexpected definition; refusing to alter it automatically.");
  }

  const [runIndexes] = await pool.query(
    `SELECT INDEX_NAME AS index_name, NON_UNIQUE AS non_unique,
            GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX) AS columns
     FROM information_schema.STATISTICS
     WHERE TABLE_SCHEMA = DATABASE()
       AND TABLE_NAME = 'print_batch_runs'
     GROUP BY INDEX_NAME, NON_UNIQUE`,
  );
  if (!Array.isArray(runIndexes)) throw new Error("Could not inspect print_batch_runs indexes.");
  const indexes = runIndexes as IndexRow[];
  const primary = indexes.find((row) => row.index_name === "PRIMARY");
  const uniqueRunId = indexes.find((row) => row.index_name === "print_batch_runs_run_uq");
  if (primary?.columns !== "batch_id" || uniqueRunId?.non_unique !== 0 || uniqueRunId.columns !== "run_id") {
    throw new Error("print_batch_runs must have a batch primary key and unique run ID.");
  }

  const [runForeignKeys] = await pool.query(
    `SELECT k.CONSTRAINT_NAME AS constraint_name,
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
       AND k.TABLE_NAME = 'print_batch_runs'
       AND k.CONSTRAINT_NAME = 'print_batch_runs_batch_fk'`,
  );
  if (!Array.isArray(runForeignKeys)) throw new Error("Could not inspect print_batch_runs foreign key.");
  const runForeignKey = (runForeignKeys as ForeignKeyRow[])[0];
  if (
    !runForeignKey ||
    runForeignKey.column_name !== "batch_id" ||
    runForeignKey.referenced_table_name !== "print_batches" ||
    runForeignKey.referenced_column_name !== "id" ||
    runForeignKey.delete_rule.toUpperCase() !== "CASCADE"
  ) {
    throw new Error("print_batch_runs batch foreign key has an unexpected definition.");
  }

  const [progressColumns] = await pool.query(
    `SELECT COLUMN_NAME AS column_name, DATA_TYPE AS data_type,
            CHARACTER_MAXIMUM_LENGTH AS character_maximum_length, IS_NULLABLE AS is_nullable
     FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE()
       AND TABLE_NAME = 'print_item_progress'`,
  );
  if (!Array.isArray(progressColumns)) throw new Error("Could not inspect print_item_progress columns.");
  let progressRunId = (progressColumns as ColumnRow[]).find((row) => row.column_name === "run_id");
  if (!progressRunId) {
    await pool.query("ALTER TABLE print_item_progress ADD COLUMN run_id VARCHAR(36) NULL");
  } else if (
    progressRunId.data_type !== "varchar" ||
    progressRunId.character_maximum_length !== 36 ||
    progressRunId.is_nullable !== "YES"
  ) {
    throw new Error("print_item_progress.run_id has an unexpected definition; refusing to alter it automatically.");
  }

  const [progressIndexes] = await pool.query(
    `SELECT INDEX_NAME AS index_name, NON_UNIQUE AS non_unique,
            GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX) AS columns
     FROM information_schema.STATISTICS
     WHERE TABLE_SCHEMA = DATABASE()
       AND TABLE_NAME = 'print_item_progress'
     GROUP BY INDEX_NAME, NON_UNIQUE`,
  );
  if (!Array.isArray(progressIndexes)) throw new Error("Could not inspect print_item_progress indexes.");
  const progressIndex = (progressIndexes as IndexRow[]).find(
    (row) => row.index_name === "print_item_progress_run_idx",
  );
  if (!progressIndex) {
    await pool.query(
      "CREATE INDEX print_item_progress_run_idx ON print_item_progress (batch_id, run_id, state)",
    );
  } else if (progressIndex.columns !== "batch_id,run_id,state" || progressIndex.non_unique !== 1) {
    throw new Error("print_item_progress_run_idx has an unexpected definition.");
  }

  const [unmatchedRuns] = await pool.query(
    `SELECT COUNT(*) AS count
     FROM print_batch_runs run
     LEFT JOIN print_item_progress progress
       ON progress.batch_id = run.batch_id
      AND progress.run_id = run.run_id
      AND progress.state = 'printing'
     WHERE progress.batch_item_id IS NULL`,
  );
  const unmatchedCount = Number((unmatchedRuns as CountRow[])[0]?.count);
  if (unmatchedCount > 0) {
    throw new Error(
      `Found ${unmatchedCount} active print run(s) without matching printing progress. ` +
        "Review them manually; this migration will not delete or rewrite progress.",
    );
  }

  await pool.query(
    `UPDATE print_item_progress progress
     LEFT JOIN print_batch_runs run
       ON run.batch_id = progress.batch_id
      AND run.run_id = progress.run_id
     SET progress.run_id = NULL,
         progress.updated_at = DATE_SUB(UTC_TIMESTAMP(3), INTERVAL 12 HOUR)
     WHERE progress.state = 'printing'
       AND run.run_id IS NULL`,
  );
  console.log("Installed and verified persistent print-run identity.");
}

main()
  .catch((error) => {
    console.error(
      "Print-run identity migration failed:",
      error instanceof Error ? error.message : error,
    );
    process.exitCode = 1;
  })
  .finally(async () => {
    await pool.end();
  });
