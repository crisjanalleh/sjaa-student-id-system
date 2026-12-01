import "dotenv/config";
import { pool } from "../src/db";

async function main() {
  const [rows] = await pool.query(
    `SELECT TABLE_NAME AS table_name
     FROM information_schema.TABLES
     WHERE TABLE_SCHEMA = DATABASE()
       AND TABLE_NAME IN (
         'academic_terms',
         'student_term_validations',
         'application_change_history'
       )`,
  );
  const existing = new Set(
    Array.isArray(rows)
      ? (rows as { table_name: string }[]).map((row) => row.table_name)
      : [],
  );

  if (!existing.has("academic_terms")) {
    await pool.query(`
      CREATE TABLE academic_terms (
        id INT NOT NULL AUTO_INCREMENT,
        school_year VARCHAR(9) NOT NULL,
        semester ENUM('first', 'second') NOT NULL,
        status ENUM('draft', 'open', 'closed') NOT NULL DEFAULT 'draft',
        starts_on DATE NULL,
        ends_on DATE NULL,
        created_by_admin_id INT NULL,
        created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
        updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
        PRIMARY KEY (id),
        UNIQUE KEY academic_terms_year_semester_uq (school_year, semester),
        KEY academic_terms_year_status_idx (school_year, status),
        CONSTRAINT academic_terms_admin_fk
          FOREIGN KEY (created_by_admin_id) REFERENCES admin_users (id)
          ON DELETE SET NULL
      ) ENGINE=InnoDB
    `);
    console.log("Created academic_terms.");
  }

  if (!existing.has("student_term_validations")) {
    await pool.query(`
      CREATE TABLE student_term_validations (
        id INT NOT NULL AUTO_INCREMENT,
        student_application_id INT NOT NULL,
        academic_term_id INT NOT NULL,
        status ENUM('validated', 'not_enrolled', 'exempt', 'revoked') NOT NULL,
        grade_level_at_validation VARCHAR(40) NOT NULL,
        track_strand_at_validation VARCHAR(120) NULL,
        validated_at DATETIME(3) NULL,
        validated_by_admin_id INT NULL,
        reason TEXT NULL,
        created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
        updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
        PRIMARY KEY (id),
        UNIQUE KEY student_term_validations_app_term_uq (student_application_id, academic_term_id),
        KEY student_term_validations_term_status_idx (academic_term_id, status),
        KEY student_term_validations_application_idx (student_application_id),
        CONSTRAINT student_term_validations_application_fk
          FOREIGN KEY (student_application_id) REFERENCES student_applications (id),
        CONSTRAINT student_term_validations_term_fk
          FOREIGN KEY (academic_term_id) REFERENCES academic_terms (id),
        CONSTRAINT student_term_validations_admin_fk
          FOREIGN KEY (validated_by_admin_id) REFERENCES admin_users (id),
        CONSTRAINT student_term_validations_state_check CHECK (
          (status = 'validated' AND validated_at IS NOT NULL AND validated_by_admin_id IS NOT NULL)
          OR (status <> 'validated' AND validated_at IS NULL AND validated_by_admin_id IS NULL
            AND CHAR_LENGTH(REGEXP_REPLACE(COALESCE(reason, ''), '[[:space:]]', '')) >= 8)
        )
      ) ENGINE=InnoDB
    `);
    console.log("Created student_term_validations.");
  }

  if (!existing.has("application_change_history")) {
    await pool.query(`
      CREATE TABLE application_change_history (
        id INT NOT NULL AUTO_INCREMENT,
        student_application_id INT NOT NULL,
        admin_user_id INT NULL,
        change_type ENUM('details', 'photo') NOT NULL,
        reason VARCHAR(500) NOT NULL,
        before_data_json JSON NOT NULL,
        after_data_json JSON NOT NULL,
        created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
        PRIMARY KEY (id),
        KEY application_change_history_app_created_idx (student_application_id, created_at),
        CONSTRAINT application_change_history_application_fk
          FOREIGN KEY (student_application_id) REFERENCES student_applications (id),
        CONSTRAINT application_change_history_admin_fk
          FOREIGN KEY (admin_user_id) REFERENCES admin_users (id)
          ON DELETE SET NULL,
        CONSTRAINT application_change_history_reason_check CHECK (CHAR_LENGTH(TRIM(reason)) >= 8)
      ) ENGINE=InnoDB
    `);
    console.log("Created application_change_history.");
  }

  if (existing.size === 3) console.log("Semester validation and correction tables are already installed.");
}

main()
  .catch((error) => {
    console.error(
      "Semester validation and correction migration failed:",
      error instanceof Error ? error.message : error,
    );
    process.exitCode = 1;
  })
  .finally(async () => {
    await pool.end();
  });
