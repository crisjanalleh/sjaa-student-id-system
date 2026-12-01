import "dotenv/config";
import { pool } from "../src/db";

type TableRow = { engine: string | null };
type ColumnRow = {
  column_name: string;
  data_type: string;
  column_type: string;
  extra: string;
  generation_expression: string | null;
};
type IndexRow = {
  index_name: string;
  non_unique: number;
  seq_in_index: number;
  column_name: string;
};
type CountRow = { row_count: number | string };
type DuplicateRow = {
  id: number;
  version: number;
  school_year: string;
  updated_at: Date | string;
};
type IndexDefinition = { name: string; nonUnique: number; columns: string[] };

const TABLE_NAME = "id_template_config";
const GUARD_COLUMN = "singleton_guard";
const GUARD_INDEX = "id_template_config_singleton_uq";

function normalizeExpression(expression: string | null): string {
  return (expression ?? "").replace(/[\s()'"`]/g, "").toLowerCase();
}

function collectIndexes(rows: IndexRow[]): IndexDefinition[] {
  const grouped = new Map<string, IndexDefinition>();
  for (const row of rows) {
    let index = grouped.get(row.index_name);
    if (!index) {
      index = { name: row.index_name, nonUnique: Number(row.non_unique), columns: [] };
      grouped.set(row.index_name, index);
    }
    index.columns[row.seq_in_index - 1] = row.column_name;
  }
  return [...grouped.values()];
}

async function readGuardColumn(): Promise<ColumnRow | undefined> {
  const [rows] = await pool.query(
    `SELECT COLUMN_NAME AS column_name, DATA_TYPE AS data_type,
            COLUMN_TYPE AS column_type,
            EXTRA AS extra, GENERATION_EXPRESSION AS generation_expression
     FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE()
       AND TABLE_NAME = ?
       AND COLUMN_NAME = ?`,
    [TABLE_NAME, GUARD_COLUMN],
  );
  if (!Array.isArray(rows)) throw new Error("Could not inspect the singleton guard column.");
  return (rows as ColumnRow[])[0];
}

async function readIndexes(): Promise<IndexDefinition[]> {
  const [rows] = await pool.query(
    `SELECT INDEX_NAME AS index_name, NON_UNIQUE AS non_unique,
            SEQ_IN_INDEX AS seq_in_index, COLUMN_NAME AS column_name
     FROM information_schema.STATISTICS
     WHERE TABLE_SCHEMA = DATABASE()
       AND TABLE_NAME = ?
     ORDER BY INDEX_NAME, SEQ_IN_INDEX`,
    [TABLE_NAME],
  );
  if (!Array.isArray(rows)) throw new Error("Could not inspect template configuration indexes.");
  return collectIndexes(rows as IndexRow[]);
}

function isExpectedGuardColumn(column: ColumnRow | undefined): boolean {
  return Boolean(
    column &&
      column.data_type.toLowerCase() === "int" &&
      column.column_type.toLowerCase().replace(/\(\d+\)/, "") === "int" &&
      column.extra.toUpperCase().replace(/\s+/g, " ").trim() === "VIRTUAL GENERATED" &&
      normalizeExpression(column.generation_expression) === "1",
  );
}

function isExpectedGuardIndex(index: IndexDefinition | undefined): boolean {
  return Boolean(
    index &&
      index.nonUnique === 0 &&
      index.columns.join(",") === GUARD_COLUMN,
  );
}

async function main() {
  const [tableRows] = await pool.query(
    `SELECT ENGINE AS engine
     FROM information_schema.TABLES
     WHERE TABLE_SCHEMA = DATABASE()
       AND TABLE_NAME = ?`,
    [TABLE_NAME],
  );
  if (!Array.isArray(tableRows)) throw new Error(`Could not inspect ${TABLE_NAME}.`);
  const table = (tableRows as TableRow[])[0];
  if (!table) {
    console.log(`${TABLE_NAME} is not installed; skipped its singleton migration.`);
    return;
  }
  if (table.engine?.toUpperCase() !== "INNODB") {
    throw new Error(`Cannot enforce the ${TABLE_NAME} singleton: the table must use InnoDB.`);
  }

  const [requiredColumns] = await pool.query(
    `SELECT COLUMN_NAME AS column_name
     FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE()
       AND TABLE_NAME = ?
       AND COLUMN_NAME IN ('id', 'version', 'school_year', 'updated_at')`,
    [TABLE_NAME],
  );
  if (!Array.isArray(requiredColumns)) throw new Error(`Could not inspect ${TABLE_NAME} metadata columns.`);
  const availableColumns = new Set(
    (requiredColumns as { column_name: string }[]).map((row) => row.column_name),
  );
  const missingColumns = ["id", "version", "school_year", "updated_at"].filter(
    (column) => !availableColumns.has(column),
  );
  if (missingColumns.length > 0) {
    throw new Error(
      `Cannot enforce the ${TABLE_NAME} singleton: required column(s) are missing: ${missingColumns.join(", ")}.`,
    );
  }

  const [counts] = await pool.query(
    `SELECT COUNT(*) AS row_count FROM ${TABLE_NAME}`,
  );
  if (!Array.isArray(counts)) throw new Error(`Could not count rows in ${TABLE_NAME}.`);
  const rowCount = Number((counts as CountRow[])[0]?.row_count);
  if (rowCount > 1) {
    const [duplicates] = await pool.query(
      `SELECT id, version, school_year, updated_at
       FROM ${TABLE_NAME}
       ORDER BY id`,
    );
    if (!Array.isArray(duplicates)) throw new Error(`Could not inspect duplicate rows in ${TABLE_NAME}.`);
    const details = (duplicates as DuplicateRow[])
      .map((row) =>
        `id=${row.id}, version=${row.version}, school_year=${row.school_year}, updated_at=${row.updated_at}`,
      )
      .join("; ");
    throw new Error(
      `Found ${rowCount} rows in ${TABLE_NAME}: ${details}. ` +
        "No rows were changed; manually reconcile the configurations, then rerun the migration.",
    );
  }

  const [columns] = await pool.query(
    `SELECT COLUMN_NAME AS column_name, DATA_TYPE AS data_type,
            COLUMN_TYPE AS column_type,
            EXTRA AS extra, GENERATION_EXPRESSION AS generation_expression
     FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE()
       AND TABLE_NAME = ?
     ORDER BY ORDINAL_POSITION`,
    [TABLE_NAME],
  );
  if (!Array.isArray(columns)) throw new Error(`Could not inspect columns in ${TABLE_NAME}.`);
  const guard = (columns as ColumnRow[]).find((column) => column.column_name === GUARD_COLUMN);
  if (guard && !isExpectedGuardColumn(guard)) {
    throw new Error(
      `${TABLE_NAME}.${GUARD_COLUMN} exists with an unexpected definition; refusing to alter it.`,
    );
  }

  const indexes = await readIndexes();
  const guardIndex = indexes.find((index) => index.name === GUARD_INDEX);
  if (guardIndex && !isExpectedGuardIndex(guardIndex)) {
    throw new Error(
      `Index ${GUARD_INDEX} exists with an unexpected definition; refusing to alter it.`,
    );
  }
  if (guardIndex && !guard) {
    throw new Error(`Index ${GUARD_INDEX} exists without its generated column; refusing to alter the schema.`);
  }

  if (!guard) {
    await pool.query(
      `ALTER TABLE ${TABLE_NAME}
       ADD COLUMN ${GUARD_COLUMN} INT GENERATED ALWAYS AS (1) VIRTUAL`,
    );
  }
  if (!guardIndex) {
    await pool.query(
      `CREATE UNIQUE INDEX ${GUARD_INDEX} ON ${TABLE_NAME} (${GUARD_COLUMN})`,
    );
  }

  const finalColumn = await readGuardColumn();
  const finalIndexes = await readIndexes();
  const finalIndex = finalIndexes.find((index) => index.name === GUARD_INDEX);
  if (!isExpectedGuardColumn(finalColumn) || !isExpectedGuardIndex(finalIndex)) {
    throw new Error(
      `The ${TABLE_NAME} singleton guard did not match the required generated column and unique index.`,
    );
  }
  console.log(`Installed and verified the ${TABLE_NAME} singleton guard.`);
}

main()
  .catch((error) => {
    console.error(
      "Template configuration singleton migration failed:",
      error instanceof Error ? error.message : error,
    );
    console.error(
      "No configuration rows are deleted or rewritten. DDL steps are repeatable; correct any reported issue and rerun the migration.",
    );
    process.exitCode = 1;
  })
  .finally(async () => {
    await pool.end();
  });
