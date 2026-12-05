import "dotenv/config";
import { pool } from "../src/db";

type ColumnRow = { column_name: string };

async function main() {
  const [rows] = await pool.query(
    `SELECT COLUMN_NAME AS column_name
     FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE()
       AND TABLE_NAME = 'id_template_config'
       AND COLUMN_NAME = 'document_schema_version'`,
  );
  if (!Array.isArray(rows)) {
    throw new Error("Could not inspect id_template_config columns.");
  }

  if ((rows as ColumnRow[]).length === 0) {
    await pool.query(
      `ALTER TABLE id_template_config
       ADD COLUMN document_schema_version INT NOT NULL DEFAULT 1`,
    );
    console.log("Added document_schema_version column to id_template_config.");
  } else {
    console.log("document_schema_version is already installed.");
  }
}

main()
  .catch((error) => {
    console.error(
      "Template document schema version migration failed:",
      error instanceof Error ? error.message : error,
    );
    process.exitCode = 1;
  })
  .finally(async () => {
    await pool.end();
  });