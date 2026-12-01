import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createConnection } from "mysql2/promise";
import { resolveMigrationOrder, runMigrations } from "../scripts/migrate-all.mjs";
import { validateTestDatabaseUrl } from "../scripts/validate-test-url.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const baseTarget = validateTestDatabaseUrl(process.env.TEST_DATABASE_URL);

function fixtureTarget(rawUrl, label) {
  const target = validateTestDatabaseUrl(rawUrl);
  if (
    target.host !== baseTarget.host ||
    target.username !== baseTarget.username ||
    target.password !== baseTarget.password ||
    target.dbName === baseTarget.dbName
  ) {
    throw new Error(`${label} must use a separate database on the validated local test server.`);
  }
  return target;
}

const legacyTarget = fixtureTarget(process.env.MIGRATION_FIXTURE_DATABASE_URL, "Migration fixture");
const schemaTarget = fixtureTarget(process.env.MIGRATION_SCHEMA_PUSH_DATABASE_URL, "Schema-push fixture");
if (legacyTarget.dbName === schemaTarget.dbName) {
  throw new Error("Migration and schema-push fixtures must use separate databases.");
}

function databaseConfig(target) {
  return {
    host: target.host,
    port: target.parsed.port ? Number(target.parsed.port) : 3306,
    user: target.username,
    password: target.password,
    database: target.dbName,
  };
}

async function withConnection(target, action) {
  const connection = await createConnection(databaseConfig(target));
  try {
    return await action(connection);
  } finally {
    await connection.end();
  }
}

async function assertMariaDb10432(connection) {
  const [rows] = await connection.query("SELECT VERSION() AS version");
  const version = rows[0]?.version;
  assert.match(String(version), /^10\.4\.32-MariaDB/i, "tests require MariaDB 10.4.32");
  for (const [reason, expectedLength] of [
    [null, 0],
    ["short", 5],
    ["\t".repeat(8), 0],
    ["\n".repeat(8), 0],
    [" \tshort\n  ", 5],
    ["No change after review", 19],
  ]) {
    const [lengthRows] = await connection.execute(
      `SELECT CHAR_LENGTH(
         REGEXP_REPLACE(COALESCE(?, ''), '[[:space:]]', '')
       ) AS non_whitespace_length`,
      [reason],
    );
    assert.equal(
      Number(lengthRows[0].non_whitespace_length),
      expectedLength,
      "MariaDB 10.4 REGEXP_REPLACE must count non-whitespace characters",
    );
  }
}

function childEnv(target) {
  return {
    ...process.env,
    DATABASE_URL: target.url,
    TEST_DATABASE_URL: target.url,
  };
}

function migrationOptions(target, migrationFiles) {
  return {
    quiet: true,
    migrationFiles,
    env: childEnv(target),
  };
}

function runMigrationScript(target, file) {
  const tsxCli = path.join(root, "node_modules", "tsx", "dist", "cli.mjs");
  const script = path.join(root, "scripts", file);
  const result = spawnSync(process.execPath, [tsxCli, script], {
    cwd: root,
    env: childEnv(target),
    encoding: "utf8",
  });
  if (result.error) throw result.error;
  return {
    status: result.status,
    signal: result.signal,
    output: `${result.stdout || ""}\n${result.stderr || ""}`
      .replaceAll(baseTarget.url, "[redacted test database URL]")
      .replaceAll(legacyTarget.url, "[redacted test database URL]")
      .replaceAll(schemaTarget.url, "[redacted test database URL]"),
  };
}

function normalizeCheck(clause) {
  return String(clause).toLowerCase().replace(/`/g, "").replace(/\s+/g, "");
}

async function getValidationCheck(connection, constraintName = "student_term_validations_state_check") {
  const [rows] = await connection.query(
    `SELECT CHECK_CLAUSE AS check_clause
     FROM information_schema.CHECK_CONSTRAINTS
     WHERE CONSTRAINT_SCHEMA = DATABASE()
       AND TABLE_NAME = 'student_term_validations'
       AND CONSTRAINT_NAME = ?`,
    [constraintName],
  );
  assert.equal(rows.length, 1, `${constraintName} should exist exactly once`);
  return rows[0].check_clause;
}

function hasNonWhitespaceReasonCheck(clause) {
  return normalizeCheck(clause).includes(
    "char_length(regexp_replace(coalesce(reason,''),'[[:space:]]',''))>=8",
  );
}

async function insertValidation(connection, {
  applicationId,
  status,
  validatedAt = null,
  validatedByAdminId = null,
  reason = null,
  source = "digital",
}) {
  return connection.execute(
    `INSERT INTO student_term_validations (
       student_application_id, academic_term_id, status, grade_level_at_validation,
       validated_at, validated_by_admin_id, reason, source
     ) VALUES (?, 1, ?, 'Grade 11', ?, ?, ?, ?)`,
    [applicationId, status, validatedAt, validatedByAdminId, reason, source],
  );
}

function rejectsCheck(error) {
  return error?.errno === 4025 || error?.code === "ER_CONSTRAINT_FAILED";
}

async function assertForeignKey(connection) {
  const [rows] = await connection.query(
    `SELECT
       k.CONSTRAINT_NAME AS constraint_name,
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
       AND k.TABLE_NAME = 'print_item_progress'
       AND k.CONSTRAINT_NAME = 'print_item_progress_batch_item_fk'
       AND k.REFERENCED_TABLE_NAME IS NOT NULL
     ORDER BY k.ORDINAL_POSITION`,
  );
  assert.deepEqual(rows, [
    {
      constraint_name: "print_item_progress_batch_item_fk",
      column_name: "batch_item_id",
      referenced_table_name: "print_batch_items",
      referenced_column_name: "id",
      ordinal_position: 1,
      delete_rule: "CASCADE",
    },
    {
      constraint_name: "print_item_progress_batch_item_fk",
      column_name: "batch_id",
      referenced_table_name: "print_batch_items",
      referenced_column_name: "batch_id",
      ordinal_position: 2,
      delete_rule: "CASCADE",
    },
  ]);
}

async function assertCompositeIndexes(connection) {
  const [parentIndexes] = await connection.query(
    `SELECT NON_UNIQUE AS non_unique,
            GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX) AS columns
     FROM information_schema.STATISTICS
     WHERE TABLE_SCHEMA = DATABASE()
       AND TABLE_NAME = 'print_batch_items'
       AND INDEX_NAME = 'print_batch_items_id_batch_uq'
     GROUP BY INDEX_NAME`,
  );
  assert.deepEqual(parentIndexes, [{ non_unique: 0, columns: "id,batch_id" }]);
  const [childIndexes] = await connection.query(
    `SELECT GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX) AS columns
     FROM information_schema.STATISTICS
     WHERE TABLE_SCHEMA = DATABASE()
       AND TABLE_NAME = 'print_item_progress'
       AND INDEX_NAME = 'print_item_progress_item_batch_idx'
     GROUP BY INDEX_NAME`,
  );
  assert.deepEqual(childIndexes, [{ columns: "batch_item_id,batch_id" }]);
}

async function assertTemplateSingletonGuard(connection) {
  const [columns] = await connection.query(
    `SELECT COLUMN_NAME AS column_name, COLUMN_TYPE AS column_type,
            EXTRA AS extra, GENERATION_EXPRESSION AS generation_expression
     FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE()
       AND TABLE_NAME = 'id_template_config'
       AND COLUMN_NAME = 'singleton_guard'`,
  );
  assert.equal(columns.length, 1);
  assert.equal(
    String(columns[0].column_type).toLowerCase().replace(/\(\d+\)/, ""),
    "int",
  );
  assert.equal(String(columns[0].extra).toUpperCase(), "VIRTUAL GENERATED");
  assert.equal(String(columns[0].generation_expression).replace(/[\s()'"`]/g, ""), "1");

  const [indexes] = await connection.query(
    `SELECT NON_UNIQUE AS non_unique,
            GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX) AS columns
     FROM information_schema.STATISTICS
     WHERE TABLE_SCHEMA = DATABASE()
       AND TABLE_NAME = 'id_template_config'
       AND INDEX_NAME = 'id_template_config_singleton_uq'
     GROUP BY INDEX_NAME`,
  );
  assert.deepEqual(indexes, [{ non_unique: 0, columns: "singleton_guard" }]);
}

async function createLegacyTemplateConfig(connection) {
  await connection.query("DROP TABLE IF EXISTS id_template_config");
  await connection.query(
    `CREATE TABLE id_template_config (
       id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
       version INT NOT NULL DEFAULT 1,
       school_year VARCHAR(20) NOT NULL,
       updated_at DATETIME(3) NOT NULL
     ) ENGINE=InnoDB`,
  );
}

test("MariaDB schema and historical migration fixtures", async (t) => {
  await withConnection(legacyTarget, assertMariaDb10432);
  await withConnection(schemaTarget, assertMariaDb10432);

  await t.test("Drizzle push creates print progress foreign key", async () => {
    const drizzleCli = path.join(root, "node_modules", "drizzle-kit", "bin.cjs");
    const result = spawnSync(process.execPath, [drizzleCli, "push"], {
      cwd: root,
      env: childEnv(schemaTarget),
      encoding: "utf8",
    });
    const output = `${result.stdout || ""}\n${result.stderr || ""}`
      .replaceAll(baseTarget.url, "[redacted test database URL]")
      .replaceAll(schemaTarget.url, "[redacted test database URL]");
    assert.equal(result.error, undefined, output);
    assert.equal(result.signal, null, output);
    assert.equal(result.status, 0, output);
    await withConnection(schemaTarget, assertForeignKey);
    await withConnection(schemaTarget, assertCompositeIndexes);
    await withConnection(schemaTarget, assertTemplateSingletonGuard);
    await withConnection(schemaTarget, async (connection) => {
      await connection.execute(
        "INSERT INTO id_template_config (school_year) VALUES (?)",
        ["2030-2031"],
      );
      await assert.rejects(() =>
        connection.execute(
          "INSERT INTO id_template_config (school_year) VALUES (?)",
          ["2031-2032"],
        ),
      );
      await assert.rejects(() =>
        connection.execute(
          "INSERT INTO id_template_config (school_year, singleton_guard) VALUES (?, 2)",
          ["2031-2032"],
        ),
      );
      await connection.execute(
        "UPDATE id_template_config SET singleton_guard = 2 WHERE id = 1",
      );
      const [rows] = await connection.query(
        "SELECT singleton_guard FROM id_template_config WHERE id = 1",
      );
      assert.deepEqual(rows, [{ singleton_guard: 1 }]);
    });
  });

  await t.test("orientation migrations upgrade the old schema in dependency order", async () => {
    await withConnection(legacyTarget, async (connection) => {
      await connection.query(
        `CREATE TABLE id_template_config (
           id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
           school_year VARCHAR(20) NOT NULL
         ) ENGINE=InnoDB`,
      );
      await connection.execute(
        "INSERT INTO id_template_config (school_year) VALUES (?)",
        ["2026-2027"],
      );
    });

    const migrationFiles = [
      "migrate-portrait-template.ts",
      "migrate-template-orientation.ts",
    ];
    assert.deepEqual(
      resolveMigrationOrder(migrationFiles),
      ["migrate-template-orientation.ts", "migrate-portrait-template.ts"],
    );
    assert.equal(
      runMigrations(migrationOptions(legacyTarget, migrationFiles)),
      true,
      "actual orientation migration sequence should succeed",
    );

    await withConnection(legacyTarget, async (connection) => {
      const [columns] = await connection.query(
        `SELECT COLUMN_TYPE AS column_type, COLUMN_DEFAULT AS column_default
         FROM information_schema.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE()
           AND TABLE_NAME = 'id_template_config'
           AND COLUMN_NAME = 'orientation'`,
      );
      assert.equal(columns.length, 1);
      assert.equal(String(columns[0].column_type).toLowerCase(), "enum('landscape','portrait')");
      assert.ok(
        ["portrait", "'portrait'"].includes(String(columns[0].column_default)),
        "orientation default should be portrait, with MariaDB metadata quotes allowed",
      );
      const [rows] = await connection.query("SELECT orientation FROM id_template_config");
      assert.deepEqual(rows, [{ orientation: "portrait" }]);
    });
  });

  await t.test("validation reason migration rejects bad data and preserves history", async () => {
    await withConnection(legacyTarget, async (connection) => {
      await connection.query("DROP TABLE id_template_config");
      await connection.query(
        "CREATE TABLE admin_users (id INT NOT NULL AUTO_INCREMENT PRIMARY KEY) ENGINE=InnoDB",
      );
      await connection.query(
        "CREATE TABLE student_applications (id INT NOT NULL AUTO_INCREMENT PRIMARY KEY) ENGINE=InnoDB",
      );
      await connection.query(
        `CREATE TABLE print_batch_items (
           id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
           card_snapshot JSON NULL
         ) ENGINE=InnoDB`,
      );
    });

    const migrationFiles = [
      "migrate-validation-card-snapshots.ts",
      "migrate-validation-reason-check.ts",
      "migrate-semester-validation-and-corrections.ts",
    ];
    assert.equal(
      runMigrations(migrationOptions(legacyTarget, migrationFiles)),
      true,
      "fresh validation migrations should install",
    );

    await withConnection(legacyTarget, async (connection) => {
      assert.ok(hasNonWhitespaceReasonCheck(await getValidationCheck(connection)));
      assert.ok(hasNonWhitespaceReasonCheck(
        await getValidationCheck(connection, "student_term_validations_provenance_check"),
      ));
      await connection.execute("INSERT INTO admin_users (id) VALUES (1)");
      await connection.execute(
        "INSERT INTO student_applications (id) VALUES (1), (2), (3), (4), (5), (6), (7), (8), (9), (10)",
      );
      await connection.execute(
        "INSERT INTO academic_terms (school_year, semester, status) VALUES ('2026-2027', 'first', 'open')",
      );

      for (const reason of [null, "short", "\t".repeat(8), "\n".repeat(8), " \tshort\n  "]) {
        await assert.rejects(
          () => insertValidation(connection, { applicationId: 1, status: "not_enrolled", reason }),
          rejectsCheck,
        );
      }
      await insertValidation(connection, {
        applicationId: 1,
        status: "not_enrolled",
        reason: "Moved schools",
      });
      await insertValidation(connection, {
        applicationId: 2,
        status: "validated",
        validatedAt: new Date("2026-11-30T12:00:00.000Z"),
        validatedByAdminId: 1,
      });
      await assert.rejects(
        () => insertValidation(connection, {
          applicationId: 3,
          status: "validated",
          validatedAt: new Date("2026-11-30T12:00:00.000Z"),
          validatedByAdminId: 1,
          source: "physical_id_stamp",
          reason: null,
        }),
        rejectsCheck,
      );

      await connection.query(
        `ALTER TABLE student_term_validations
         DROP CONSTRAINT student_term_validations_state_check,
         DROP CONSTRAINT student_term_validations_provenance_check,
         ADD CONSTRAINT student_term_validations_state_check CHECK (
           (status = 'validated' AND validated_at IS NOT NULL AND validated_by_admin_id IS NOT NULL)
           OR (status <> 'validated' AND validated_at IS NULL AND validated_by_admin_id IS NULL
             AND COALESCE(CHAR_LENGTH(TRIM(reason)), 0) >= 8)
         ),
         ADD CONSTRAINT student_term_validations_provenance_check CHECK (
           source <> 'physical_id_stamp'
           OR COALESCE(CHAR_LENGTH(TRIM(reason)), 0) >= 8
         )`,
      );
      await connection.query("SET SESSION check_constraint_checks = OFF");
      await insertValidation(connection, {
        applicationId: 3,
        status: "not_enrolled",
        reason: null,
      });
      await insertValidation(connection, {
        applicationId: 4,
        status: "exempt",
        reason: "short",
      });
      await insertValidation(connection, {
        applicationId: 5,
        status: "revoked",
        reason: "\t".repeat(8),
      });
      await insertValidation(connection, {
        applicationId: 6,
        status: "not_enrolled",
        reason: "\n".repeat(8),
      });
      await insertValidation(connection, {
        applicationId: 7,
        status: "exempt",
        reason: " \tshort\n  ",
      });
      await insertValidation(connection, {
        applicationId: 8,
        status: "validated",
        validatedAt: new Date("2026-11-30T12:00:00.000Z"),
        validatedByAdminId: 1,
        source: "physical_id_stamp",
        reason: "\t".repeat(8),
      });
      await connection.query("SET SESSION check_constraint_checks = ON");
    });

    const failedMigration = runMigrationScript(legacyTarget, "migrate-validation-reason-check.ts");
    assert.notEqual(failedMigration.status, 0, "invalid historical rows must block the migration");
    assert.match(failedMigration.output, /Found 6 validation record/);
    await withConnection(legacyTarget, async (connection) => {
      const [rows] = await connection.query(
        `SELECT student_application_id, status, reason, HEX(reason) AS reason_hex
         FROM student_term_validations
         WHERE student_application_id BETWEEN 3 AND 8
         ORDER BY student_application_id`,
      );
      assert.deepEqual(rows, [
        { student_application_id: 3, status: "not_enrolled", reason: null, reason_hex: null },
        { student_application_id: 4, status: "exempt", reason: "short", reason_hex: "73686F7274" },
        { student_application_id: 5, status: "revoked", reason: "\t".repeat(8), reason_hex: "0909090909090909" },
        { student_application_id: 6, status: "not_enrolled", reason: "\n".repeat(8), reason_hex: "0A0A0A0A0A0A0A0A" },
        { student_application_id: 7, status: "exempt", reason: " \tshort\n  ", reason_hex: "200973686F72740A2020" },
        { student_application_id: 8, status: "validated", reason: "\t".repeat(8), reason_hex: "0909090909090909" },
      ]);
      assert.doesNotMatch(normalizeCheck(await getValidationCheck(connection)), /regexp_replace/);
      assert.doesNotMatch(
        normalizeCheck(await getValidationCheck(connection, "student_term_validations_provenance_check")),
        /regexp_replace/,
      );
      await connection.query(
        "DELETE FROM student_term_validations WHERE student_application_id BETWEEN 3 AND 8",
      );
    });

    const correctiveMigrations = [
      "migrate-semester-validation-and-corrections.ts",
      "migrate-validation-card-snapshots.ts",
      "migrate-validation-reason-check.ts",
    ];
    assert.equal(
      runMigrations(migrationOptions(legacyTarget, correctiveMigrations)),
      true,
      "corrective validation migration should install after fixture rows are removed",
    );
    assert.equal(
      runMigrations(migrationOptions(legacyTarget, correctiveMigrations)),
      true,
      "corrective validation migration should be idempotent",
    );
    await withConnection(legacyTarget, async (connection) => {
      assert.ok(hasNonWhitespaceReasonCheck(await getValidationCheck(connection)));
      assert.ok(hasNonWhitespaceReasonCheck(
        await getValidationCheck(connection, "student_term_validations_provenance_check"),
      ));
      for (const reason of [null, "short", "\t".repeat(8), "\n".repeat(8), " \tshort\n  "]) {
        await assert.rejects(
          () => insertValidation(connection, { applicationId: 9, status: "revoked", reason }),
          rejectsCheck,
        );
      }
      await assert.rejects(
        () => insertValidation(connection, {
          applicationId: 9,
          status: "validated",
          validatedAt: new Date("2026-11-30T12:00:00.000Z"),
          validatedByAdminId: 1,
          source: "physical_id_stamp",
          reason: "\t".repeat(8),
        }),
        rejectsCheck,
      );
      await insertValidation(connection, {
        applicationId: 10,
        status: "not_enrolled",
        reason: "No change after review",
      });
    });
  });

  await t.test("print progress migration rejects invalid rows and upgrades the legacy FK safely", async () => {
    await withConnection(legacyTarget, async (connection) => {
      await connection.query(
        "CREATE TABLE print_batches (id INT NOT NULL AUTO_INCREMENT PRIMARY KEY) ENGINE=InnoDB",
      );
      await connection.query("INSERT INTO print_batches (id) VALUES (1), (2)");
      await connection.query(
        "ALTER TABLE print_batch_items ADD COLUMN batch_id INT NOT NULL DEFAULT 1",
      );
      await connection.query(
        `CREATE TABLE print_item_progress (
           batch_item_id INT NOT NULL PRIMARY KEY,
           batch_id INT NOT NULL,
           state VARCHAR(12) NOT NULL,
           updated_at DATETIME(3) NOT NULL,
           INDEX print_item_progress_batch_state_idx (batch_id, state)
         ) ENGINE=InnoDB`,
      );
      await connection.query("INSERT INTO print_batch_items (id, batch_id) VALUES (501, 1), (503, 2)");
      await connection.query(
        `INSERT INTO print_item_progress (batch_item_id, batch_id, state, updated_at)
         VALUES
           (501, 1, 'printed', '2026-11-30 12:34:56.789'),
           (502, 1, 'printing', '2026-11-30 12:34:57.789'),
           (503, 1, 'printing', '2026-11-30 12:34:58.789')`,
      );
    });

    const failedMigration = runMigrationScript(legacyTarget, "migrate-print-progress-foreign-key.ts");
    assert.notEqual(failedMigration.status, 0, "orphaned and mismatched rows must block the migration");
    assert.match(failedMigration.output, /Found 1 orphaned print progress row/);
    assert.match(failedMigration.output, /Found 1 mismatched print progress row/);
    await withConnection(legacyTarget, async (connection) => {
      const [rows] = await connection.query(
        `SELECT batch_item_id, batch_id, state,
                DATE_FORMAT(updated_at, '%Y-%m-%d %H:%i:%s.%f') AS updated_at
         FROM print_item_progress ORDER BY batch_item_id`,
      );
      assert.deepEqual(rows, [
        { batch_item_id: 501, batch_id: 1, state: "printed", updated_at: "2026-11-30 12:34:56.789000" },
        { batch_item_id: 502, batch_id: 1, state: "printing", updated_at: "2026-11-30 12:34:57.789000" },
        { batch_item_id: 503, batch_id: 1, state: "printing", updated_at: "2026-11-30 12:34:58.789000" },
      ]);
      await connection.query("DELETE FROM print_item_progress WHERE batch_item_id IN (502, 503)");
      await connection.query(
        `ALTER TABLE print_item_progress
         ADD CONSTRAINT print_item_progress_item_fk
         FOREIGN KEY (batch_item_id) REFERENCES print_batch_items (id) ON DELETE CASCADE`,
      );
    });

    const migrationFiles = ["migrate-print-progress-foreign-key.ts"];
    assert.equal(runMigrations(migrationOptions(legacyTarget, migrationFiles)), true);
    await withConnection(legacyTarget, async (connection) => {
      await connection.query(
        `ALTER TABLE print_item_progress
         ADD CONSTRAINT print_item_progress_item_fk
         FOREIGN KEY (batch_item_id) REFERENCES print_batch_items (id) ON DELETE CASCADE`,
      );
    });
    assert.equal(runMigrations(migrationOptions(legacyTarget, migrationFiles)), true);
    assert.equal(runMigrations(migrationOptions(legacyTarget, migrationFiles)), true);
    await withConnection(legacyTarget, async (connection) => {
      await assertForeignKey(connection);
      const [constraintCount] = await connection.query(
        `SELECT COUNT(*) AS count
         FROM information_schema.TABLE_CONSTRAINTS
         WHERE CONSTRAINT_SCHEMA = DATABASE()
           AND TABLE_NAME = 'print_item_progress'
           AND CONSTRAINT_NAME = 'print_item_progress_batch_item_fk'
           AND CONSTRAINT_TYPE = 'FOREIGN KEY'`,
      );
      assert.equal(Number(constraintCount[0].count), 1);
      const [legacyCount] = await connection.query(
        `SELECT COUNT(*) AS count
         FROM information_schema.TABLE_CONSTRAINTS
         WHERE CONSTRAINT_SCHEMA = DATABASE()
           AND TABLE_NAME = 'print_item_progress'
           AND CONSTRAINT_NAME = 'print_item_progress_item_fk'
           AND CONSTRAINT_TYPE = 'FOREIGN KEY'`,
      );
      assert.equal(Number(legacyCount[0].count), 0);
      await assertCompositeIndexes(connection);
      const [validProgress] = await connection.query(
        `SELECT batch_item_id, batch_id, state,
                DATE_FORMAT(updated_at, '%Y-%m-%d %H:%i:%s.%f') AS updated_at
         FROM print_item_progress WHERE batch_item_id = 501`,
      );
      assert.deepEqual(validProgress, [{
        batch_item_id: 501,
        batch_id: 1,
        state: "printed",
        updated_at: "2026-11-30 12:34:56.789000",
      }]);

      await assert.rejects(
        () => connection.query(
          `INSERT INTO print_item_progress (batch_item_id, batch_id, state, updated_at)
           VALUES (501, 2, 'printed', NOW(3))`,
        ),
      );
      await assert.rejects(
        () => connection.query(
          `INSERT INTO print_item_progress (batch_item_id, batch_id, state, updated_at)
           VALUES (599, 1, 'printed', NOW(3))`,
        ),
      );

      await connection.query("DELETE FROM print_batch_items WHERE id = 501");
      const [progress] = await connection.query(
        "SELECT batch_item_id FROM print_item_progress WHERE batch_item_id = 501",
      );
      assert.deepEqual(progress, []);
    });
  });

  await t.test("print-run identity migration preserves printed rows and invalidates legacy runs idempotently", async () => {
    await withConnection(legacyTarget, async (connection) => {
      await connection.query(
        "INSERT INTO print_batch_items (id, batch_id) VALUES (601, 1), (602, 1)",
      );
      await connection.query(
        `INSERT INTO print_item_progress (batch_item_id, batch_id, state, updated_at)
         VALUES (601, 1, 'printed', NOW(3)), (602, 1, 'printing', NOW(3))`,
      );
    });

    const migrationFiles = [
      "migrate-print-progress-foreign-key.ts",
      "migrate-print-run-identity.ts",
    ];
    assert.equal(runMigrations(migrationOptions(legacyTarget, migrationFiles)), true);

    let printedTimestamp;
    await withConnection(legacyTarget, async (connection) => {
      const [progress] = await connection.query(
        `SELECT batch_item_id, state, run_id,
                DATE_FORMAT(updated_at, '%Y-%m-%d %H:%i:%s.%f') AS updated_at,
                updated_at <= DATE_SUB(UTC_TIMESTAMP(3), INTERVAL 12 HOUR) AS is_stale
         FROM print_item_progress
         WHERE batch_item_id IN (601, 602)
         ORDER BY batch_item_id`,
      );
      assert.equal(progress[0].state, "printed");
      assert.equal(progress[0].run_id, null);
      printedTimestamp = progress[0].updated_at;
      assert.equal(progress[1].state, "printing");
      assert.equal(progress[1].run_id, null);
      assert.equal(Number(progress[1].is_stale), 1);
      await connection.execute(
        `INSERT INTO print_batch_runs (batch_id, run_id, started_at)
         VALUES (1, '123e4567-e89b-42d3-a456-426614174000', NOW(3))`,
      );
      await connection.execute(
        `UPDATE print_item_progress
         SET run_id = '123e4567-e89b-42d3-a456-426614174000', updated_at = NOW(3)
         WHERE batch_item_id = 602`,
      );
    });

    assert.equal(runMigrations(migrationOptions(legacyTarget, migrationFiles)), true);
    await withConnection(legacyTarget, async (connection) => {
      const [progress] = await connection.query(
        `SELECT batch_item_id, state, run_id,
                DATE_FORMAT(updated_at, '%Y-%m-%d %H:%i:%s.%f') AS updated_at
         FROM print_item_progress
         WHERE batch_item_id IN (601, 602)
         ORDER BY batch_item_id`,
      );
      assert.equal(progress[0].state, "printed");
      assert.equal(progress[0].run_id, null);
      assert.equal(progress[0].updated_at, printedTimestamp);
      assert.equal(progress[1].state, "printing");
      assert.equal(progress[1].run_id, "123e4567-e89b-42d3-a456-426614174000");
    });
  });

  await t.test("template singleton migration upgrades legacy schemas without changing configuration rows", async (t) => {
    const migrationFiles = ["migrate-template-config-singleton.ts"];

    await t.test("missing table is skipped safely", async () => {
      await withConnection(legacyTarget, async (connection) => {
        await connection.query("DROP TABLE IF EXISTS id_template_config");
      });
      assert.equal(runMigrations(migrationOptions(legacyTarget, migrationFiles)), true);
    });

    await t.test("empty legacy table and repeated execution succeed", async () => {
      await withConnection(legacyTarget, createLegacyTemplateConfig);
      assert.equal(runMigrations(migrationOptions(legacyTarget, migrationFiles)), true);
      assert.equal(runMigrations(migrationOptions(legacyTarget, migrationFiles)), true);
      await withConnection(legacyTarget, async (connection) => {
        await assertTemplateSingletonGuard(connection);
        const [rows] = await connection.query("SELECT id FROM id_template_config");
        assert.deepEqual(rows, []);
      });
    });

    await t.test("one existing row survives unchanged", async () => {
      await withConnection(legacyTarget, async (connection) => {
        await createLegacyTemplateConfig(connection);
        await connection.execute(
          `INSERT INTO id_template_config (id, version, school_year, updated_at)
           VALUES (41, 9, '2029-2030', '2028-07-14 08:09:10.123')`,
        );
      });
      assert.equal(runMigrations(migrationOptions(legacyTarget, migrationFiles)), true);
      assert.equal(runMigrations(migrationOptions(legacyTarget, migrationFiles)), true);
      await withConnection(legacyTarget, async (connection) => {
        await assertTemplateSingletonGuard(connection);
        const [rows] = await connection.query(
          `SELECT id, version, school_year,
                  DATE_FORMAT(updated_at, '%Y-%m-%d %H:%i:%s.%f') AS updated_at
           FROM id_template_config`,
        );
        assert.deepEqual(rows, [{
          id: 41,
          version: 9,
          school_year: "2029-2030",
          updated_at: "2028-07-14 08:09:10.123000",
        }]);
      });
    });

    await t.test("duplicate legacy rows fail closed and remain unchanged", async () => {
      await withConnection(legacyTarget, async (connection) => {
        await createLegacyTemplateConfig(connection);
        await connection.query(
          `INSERT INTO id_template_config (id, version, school_year, updated_at)
           VALUES
             (51, 2, '2027-2028', '2026-07-01 01:02:03.004'),
             (52, 4, '2029-2030', '2028-07-02 04:05:06.007')`,
        );
      });
      const failedMigration = runMigrationScript(legacyTarget, migrationFiles[0]);
      assert.notEqual(failedMigration.status, 0);
      assert.match(failedMigration.output, /Found 2 rows in id_template_config/);
      assert.match(failedMigration.output, /id=51, version=2, school_year=2027-2028/);
      assert.match(failedMigration.output, /id=52, version=4, school_year=2029-2030/);
      assert.match(failedMigration.output, /manually reconcile/i);
      await withConnection(legacyTarget, async (connection) => {
        const [rows] = await connection.query(
          `SELECT id, version, school_year,
                  DATE_FORMAT(updated_at, '%Y-%m-%d %H:%i:%s.%f') AS updated_at
           FROM id_template_config ORDER BY id`,
        );
        assert.deepEqual(rows, [
          { id: 51, version: 2, school_year: "2027-2028", updated_at: "2026-07-01 01:02:03.004000" },
          { id: 52, version: 4, school_year: "2029-2030", updated_at: "2028-07-02 04:05:06.007000" },
        ]);
      });
    });

    await t.test("a generated column without its index resumes successfully", async () => {
      await withConnection(legacyTarget, async (connection) => {
        await createLegacyTemplateConfig(connection);
        await connection.execute(
          `INSERT INTO id_template_config (id, version, school_year, updated_at)
           VALUES (61, 3, '2030-2031', '2029-07-03 07:08:09.010')`,
        );
        await connection.query(
          `ALTER TABLE id_template_config
           ADD COLUMN singleton_guard INT GENERATED ALWAYS AS (1) VIRTUAL`,
        );
      });
      assert.equal(runMigrations(migrationOptions(legacyTarget, migrationFiles)), true);
      await withConnection(legacyTarget, async (connection) => {
        await assertTemplateSingletonGuard(connection);
        const [rows] = await connection.query(
          "SELECT id, version, school_year FROM id_template_config",
        );
        assert.deepEqual(rows, [{ id: 61, version: 3, school_year: "2030-2031" }]);
      });
    });

    await t.test("conflicting guard columns and indexes fail without altering them", async () => {
      await withConnection(legacyTarget, async (connection) => {
        await createLegacyTemplateConfig(connection);
        await connection.query(
          "ALTER TABLE id_template_config ADD COLUMN singleton_guard INT NOT NULL DEFAULT 1",
        );
      });
      const badColumn = runMigrationScript(legacyTarget, migrationFiles[0]);
      assert.notEqual(badColumn.status, 0);
      assert.match(badColumn.output, /singleton_guard exists with an unexpected definition/);

      await withConnection(legacyTarget, async (connection) => {
        await createLegacyTemplateConfig(connection);
        await connection.query(
          `ALTER TABLE id_template_config
           ADD COLUMN singleton_guard INT GENERATED ALWAYS AS (1) VIRTUAL`,
        );
        await connection.query(
          "CREATE INDEX id_template_config_singleton_uq ON id_template_config (singleton_guard)",
        );
      });
      const badIndex = runMigrationScript(legacyTarget, migrationFiles[0]);
      assert.notEqual(badIndex.status, 0);
      assert.match(badIndex.output, /id_template_config_singleton_uq exists with an unexpected definition/);
      await withConnection(legacyTarget, async (connection) => {
        const [indexes] = await connection.query(
          `SELECT NON_UNIQUE AS non_unique,
                  GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX) AS columns
           FROM information_schema.STATISTICS
           WHERE TABLE_SCHEMA = DATABASE()
             AND TABLE_NAME = 'id_template_config'
             AND INDEX_NAME = 'id_template_config_singleton_uq'
           GROUP BY INDEX_NAME`,
        );
        assert.deepEqual(indexes, [{ non_unique: 1, columns: "singleton_guard" }]);
      });
    });
  });
});
