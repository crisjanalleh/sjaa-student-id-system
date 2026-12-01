import "dotenv/config";
import { pool } from "../src/db";

type TableRow = { table_name: string; engine: string | null };
type ColumnRow = {
  table_name: string;
  column_name: string;
  data_type: string;
  column_type: string;
  is_nullable: string;
};
type IndexRow = {
  table_name: string;
  index_name: string;
  non_unique: number;
  seq_in_index: number;
  column_name: string;
};
type ForeignKeyRow = {
  constraint_name: string;
  column_name: string;
  referenced_table_name: string;
  referenced_column_name: string;
  ordinal_position: number;
  delete_rule: string;
};
type CountRow = { row_count: number | string };
type SampleRow = { batch_item_id: number; batch_id: number; item_batch_id: number | null };
type IndexDefinition = {
  name: string;
  nonUnique: number;
  columns: string[];
};
type ForeignKeyDefinition = {
  name: string;
  columns: string[];
  referencedTable: string;
  referencedColumns: string[];
  deleteRule: string;
};

const TABLE_NAME = "print_item_progress";
const PARENT_TABLE = "print_batch_items";
const LEGACY_CONSTRAINT = "print_item_progress_item_fk";
const COMPOSITE_CONSTRAINT = "print_item_progress_batch_item_fk";
const PARENT_INDEX = "print_batch_items_id_batch_uq";
const CHILD_INDEX = "print_item_progress_item_batch_idx";
const CHILD_COLUMNS = ["batch_item_id", "batch_id"];
const PARENT_COLUMNS = ["id", "batch_id"];

function isForeignKey(
  definition: ForeignKeyDefinition,
  name: string,
  columns: string[],
  referencedTable: string,
  referencedColumns: string[],
): boolean {
  return (
    definition.name === name &&
    definition.columns.join(",") === columns.join(",") &&
    definition.referencedTable === referencedTable &&
    definition.referencedColumns.join(",") === referencedColumns.join(",") &&
    definition.deleteRule.toUpperCase() === "CASCADE"
  );
}

function collectIndexes(rows: IndexRow[], table: string): IndexDefinition[] {
  const grouped = new Map<string, IndexDefinition>();
  for (const row of rows.filter((entry) => entry.table_name === table)) {
    let index = grouped.get(row.index_name);
    if (!index) {
      index = { name: row.index_name, nonUnique: Number(row.non_unique), columns: [] };
      grouped.set(row.index_name, index);
    }
    index.columns[row.seq_in_index - 1] = row.column_name;
  }
  return [...grouped.values()];
}

function collectForeignKeys(rows: ForeignKeyRow[]): ForeignKeyDefinition[] {
  const grouped = new Map<string, ForeignKeyDefinition>();
  for (const row of rows) {
    let foreignKey = grouped.get(row.constraint_name);
    if (!foreignKey) {
      foreignKey = {
        name: row.constraint_name,
        columns: [],
        referencedTable: row.referenced_table_name,
        referencedColumns: [],
        deleteRule: row.delete_rule,
      };
      grouped.set(row.constraint_name, foreignKey);
    }
    foreignKey.columns[row.ordinal_position - 1] = row.column_name;
    foreignKey.referencedColumns[row.ordinal_position - 1] = row.referenced_column_name;
  }
  return [...grouped.values()];
}

async function main() {
  const [tableRows] = await pool.query(
    `SELECT TABLE_NAME AS table_name, ENGINE AS engine
     FROM information_schema.TABLES
     WHERE TABLE_SCHEMA = DATABASE()
       AND TABLE_NAME IN (?, ?)`,
    [TABLE_NAME, PARENT_TABLE],
  );
  if (!Array.isArray(tableRows)) throw new Error("Could not inspect print progress tables.");
  const tables = new Map((tableRows as TableRow[]).map((row) => [row.table_name, row]));
  if (!tables.has(TABLE_NAME)) {
    console.log("Print progress table is not installed; skipped its foreign-key migration.");
    return;
  }
  if (!tables.has(PARENT_TABLE)) {
    throw new Error(`Cannot repair ${TABLE_NAME}: required parent table ${PARENT_TABLE} is missing.`);
  }
  for (const name of [TABLE_NAME, PARENT_TABLE]) {
    if (tables.get(name)?.engine?.toUpperCase() !== "INNODB") {
      throw new Error(`Cannot repair ${TABLE_NAME}: ${name} must use InnoDB for cascading foreign keys.`);
    }
  }

  const [columnRows] = await pool.query(
    `SELECT TABLE_NAME AS table_name, COLUMN_NAME AS column_name,
            DATA_TYPE AS data_type, COLUMN_TYPE AS column_type,
            IS_NULLABLE AS is_nullable
     FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE()
       AND ((TABLE_NAME = ? AND COLUMN_NAME IN ('batch_item_id', 'batch_id'))
         OR (TABLE_NAME = ? AND COLUMN_NAME IN ('id', 'batch_id')))`,
    [TABLE_NAME, PARENT_TABLE],
  );
  if (!Array.isArray(columnRows)) throw new Error("Could not inspect print progress columns.");
  const columns = new Map(
    (columnRows as ColumnRow[]).map((row) => [`${row.table_name}.${row.column_name}`, row]),
  );
  for (const [table, column] of [
    [TABLE_NAME, "batch_item_id"],
    [TABLE_NAME, "batch_id"],
    [PARENT_TABLE, "id"],
    [PARENT_TABLE, "batch_id"],
  ]) {
    const definition = columns.get(`${table}.${column}`);
    if (!definition || definition.data_type.toLowerCase() !== "int" || definition.is_nullable !== "NO") {
      throw new Error(`Cannot repair ${TABLE_NAME}: ${table}.${column} must be a non-null INT column.`);
    }
  }
  for (const [childColumn, parentColumn] of [
    ["batch_item_id", "id"],
    ["batch_id", "batch_id"],
  ]) {
    if (
      columns.get(`${TABLE_NAME}.${childColumn}`)?.column_type.toLowerCase() !==
      columns.get(`${PARENT_TABLE}.${parentColumn}`)?.column_type.toLowerCase()
    ) {
      throw new Error(
        `Cannot repair ${TABLE_NAME}: ${TABLE_NAME}.${childColumn} and ` +
          `${PARENT_TABLE}.${parentColumn} must have matching integer definitions.`,
      );
    }
  }

  const [foreignKeyRows] = await pool.query(
    `SELECT k.CONSTRAINT_NAME AS constraint_name,
            k.COLUMN_NAME AS column_name,
            k.REFERENCED_TABLE_NAME AS referenced_table_name,
            k.REFERENCED_COLUMN_NAME AS referenced_column_name,
            k.ORDINAL_POSITION AS ordinal_position,
            r.DELETE_RULE AS delete_rule
     FROM information_schema.KEY_COLUMN_USAGE k
     JOIN information_schema.REFERENTIAL_CONSTRAINTS r
       ON r.CONSTRAINT_SCHEMA = k.CONSTRAINT_SCHEMA
      AND r.CONSTRAINT_NAME = k.CONSTRAINT_NAME
      AND r.TABLE_NAME = k.TABLE_NAME
     WHERE k.TABLE_SCHEMA = DATABASE()
       AND k.TABLE_NAME = ?
       AND k.REFERENCED_TABLE_NAME IS NOT NULL
     ORDER BY k.CONSTRAINT_NAME, k.ORDINAL_POSITION`,
    [TABLE_NAME],
  );
  if (!Array.isArray(foreignKeyRows)) throw new Error("Could not inspect print progress foreign keys.");
  const foreignKeys = collectForeignKeys(foreignKeyRows as ForeignKeyRow[]);
  let legacyForeignKey = false;
  let compositeForeignKey = false;
  for (const foreignKey of foreignKeys) {
    if (
      isForeignKey(foreignKey, LEGACY_CONSTRAINT, ["batch_item_id"], PARENT_TABLE, ["id"])
    ) {
      legacyForeignKey = true;
    } else if (
      isForeignKey(foreignKey, COMPOSITE_CONSTRAINT, CHILD_COLUMNS, PARENT_TABLE, PARENT_COLUMNS)
    ) {
      compositeForeignKey = true;
    } else {
      throw new Error(
        `Cannot repair ${TABLE_NAME}: foreign key ${foreignKey.name} has an unexpected definition; ` +
          "resolve it before rerunning this migration.",
      );
    }
  }

  const [orphanRows] = await pool.query(
    `SELECT COUNT(*) AS row_count
     FROM print_item_progress progress
     LEFT JOIN print_batch_items item ON item.id = progress.batch_item_id
     WHERE item.id IS NULL`,
  );
  const [mismatchRows] = await pool.query(
    `SELECT COUNT(*) AS row_count
     FROM print_item_progress progress
     JOIN print_batch_items item ON item.id = progress.batch_item_id
     WHERE progress.batch_id <> item.batch_id`,
  );
  if (!Array.isArray(orphanRows) || !Array.isArray(mismatchRows)) {
    throw new Error("Could not inspect print progress references.");
  }
  const orphanCount = Number((orphanRows as CountRow[])[0]?.row_count);
  const mismatchCount = Number((mismatchRows as CountRow[])[0]?.row_count);
  if (orphanCount > 0 || mismatchCount > 0) {
    const [orphanSamples] = orphanCount > 0
      ? await pool.query(
          `SELECT progress.batch_item_id, progress.batch_id, NULL AS item_batch_id
           FROM print_item_progress progress
           LEFT JOIN print_batch_items item ON item.id = progress.batch_item_id
           WHERE item.id IS NULL
           ORDER BY progress.batch_item_id LIMIT 10`,
        )
      : [[]];
    const [mismatchSamples] = mismatchCount > 0
      ? await pool.query(
          `SELECT progress.batch_item_id, progress.batch_id, item.batch_id AS item_batch_id
           FROM print_item_progress progress
           JOIN print_batch_items item ON item.id = progress.batch_item_id
           WHERE progress.batch_id <> item.batch_id
           ORDER BY progress.batch_item_id LIMIT 10`,
        )
      : [[]];
    const details = [
      orphanCount > 0
        ? `Found ${orphanCount} orphaned print progress row(s); sample batch_item_id(s): ${
            (orphanSamples as SampleRow[]).map((row) => row.batch_item_id).join(", ")
          }.`
        : "",
      mismatchCount > 0
        ? `Found ${mismatchCount} mismatched print progress row(s); samples (batch_item_id, stored batch_id, actual batch_id): ${
            (mismatchSamples as SampleRow[])
              .map((row) => `(${row.batch_item_id}, ${row.batch_id}, ${row.item_batch_id})`)
              .join(", ")
          }.`
        : "",
    ].filter(Boolean);
    throw new Error(
      `${details.join(" ")} No progress records were changed; review them manually before rerunning.`,
    );
  }

  const [indexRows] = await pool.query(
    `SELECT TABLE_NAME AS table_name, INDEX_NAME AS index_name,
            NON_UNIQUE AS non_unique, SEQ_IN_INDEX AS seq_in_index,
            COLUMN_NAME AS column_name
     FROM information_schema.STATISTICS
     WHERE TABLE_SCHEMA = DATABASE()
       AND TABLE_NAME IN (?, ?)
     ORDER BY TABLE_NAME, INDEX_NAME, SEQ_IN_INDEX`,
    [TABLE_NAME, PARENT_TABLE],
  );
  if (!Array.isArray(indexRows)) throw new Error("Could not inspect print progress indexes.");
  const indexes = indexRows as IndexRow[];
  const parentIndexes = collectIndexes(indexes, PARENT_TABLE);
  const childIndexes = collectIndexes(indexes, TABLE_NAME);
  const parentNamed = parentIndexes.find((index) => index.name === PARENT_INDEX);
  if (parentNamed && (parentNamed.nonUnique !== 0 || parentNamed.columns.join(",") !== PARENT_COLUMNS.join(","))) {
    throw new Error(`Cannot repair ${TABLE_NAME}: index ${PARENT_INDEX} has an unexpected definition.`);
  }
  if (!parentIndexes.some(
    (index) => index.nonUnique === 0 && index.columns.join(",") === PARENT_COLUMNS.join(","),
  )) {
    await pool.query(
      `CREATE UNIQUE INDEX ${PARENT_INDEX} ON ${PARENT_TABLE} (id, batch_id)`,
    );
  }

  const childNamed = childIndexes.find((index) => index.name === CHILD_INDEX);
  if (childNamed && childNamed.columns.slice(0, 2).join(",") !== CHILD_COLUMNS.join(",")) {
    throw new Error(`Cannot repair ${TABLE_NAME}: index ${CHILD_INDEX} has an unexpected definition.`);
  }
  if (!childIndexes.some((index) => index.columns.slice(0, 2).join(",") === CHILD_COLUMNS.join(","))) {
    await pool.query(
      `CREATE INDEX ${CHILD_INDEX} ON ${TABLE_NAME} (batch_item_id, batch_id)`,
    );
  }

  if (!compositeForeignKey) {
    await pool.query(
      `ALTER TABLE ${TABLE_NAME}
       ADD CONSTRAINT ${COMPOSITE_CONSTRAINT}
       FOREIGN KEY (batch_item_id, batch_id)
       REFERENCES ${PARENT_TABLE} (id, batch_id) ON DELETE CASCADE`,
    );
  }
  if (legacyForeignKey) {
    await pool.query(
      `ALTER TABLE ${TABLE_NAME} DROP FOREIGN KEY ${LEGACY_CONSTRAINT}`,
    );
  }

  const [verifiedRows] = await pool.query(
    `SELECT k.CONSTRAINT_NAME AS constraint_name,
            k.COLUMN_NAME AS column_name,
            k.REFERENCED_TABLE_NAME AS referenced_table_name,
            k.REFERENCED_COLUMN_NAME AS referenced_column_name,
            k.ORDINAL_POSITION AS ordinal_position,
            r.DELETE_RULE AS delete_rule
     FROM information_schema.KEY_COLUMN_USAGE k
     JOIN information_schema.REFERENTIAL_CONSTRAINTS r
       ON r.CONSTRAINT_SCHEMA = k.CONSTRAINT_SCHEMA
      AND r.CONSTRAINT_NAME = k.CONSTRAINT_NAME
      AND r.TABLE_NAME = k.TABLE_NAME
     WHERE k.TABLE_SCHEMA = DATABASE()
       AND k.TABLE_NAME = ?
       AND k.CONSTRAINT_NAME = ?
       AND k.REFERENCED_TABLE_NAME IS NOT NULL
     ORDER BY k.ORDINAL_POSITION`,
    [TABLE_NAME, COMPOSITE_CONSTRAINT],
  );
  if (!Array.isArray(verifiedRows)) throw new Error("Could not verify the composite print progress foreign key.");
  const [verified] = collectForeignKeys(verifiedRows as ForeignKeyRow[]);
  if (
    !verified ||
    !isForeignKey(verified, COMPOSITE_CONSTRAINT, CHILD_COLUMNS, PARENT_TABLE, PARENT_COLUMNS)
  ) {
    throw new Error(`Constraint ${COMPOSITE_CONSTRAINT} does not match the required cascading relationship.`);
  }

  const [remainingLegacy] = await pool.query(
    `SELECT COUNT(*) AS row_count
     FROM information_schema.KEY_COLUMN_USAGE
     WHERE TABLE_SCHEMA = DATABASE()
       AND TABLE_NAME = ?
       AND CONSTRAINT_NAME = ?
       AND REFERENCED_TABLE_NAME IS NOT NULL`,
    [TABLE_NAME, LEGACY_CONSTRAINT],
  );
  if (!Array.isArray(remainingLegacy) || Number((remainingLegacy as CountRow[])[0]?.row_count) !== 0) {
    throw new Error(`Legacy foreign key ${LEGACY_CONSTRAINT} remains after migration.`);
  }
  console.log("Installed and verified the cascading composite print progress foreign key.");
}

main()
  .catch((error) => {
    console.error(
      "Print progress foreign-key migration failed:",
      error instanceof Error ? error.message : error,
    );
    console.error(
      "No progress records are deleted or rewritten. DDL steps are repeatable; correct any reported issue and rerun the migration.",
    );
    process.exitCode = 1;
  })
  .finally(async () => {
    await pool.end();
  });
