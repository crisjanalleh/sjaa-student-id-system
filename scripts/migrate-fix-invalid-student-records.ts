import "dotenv/config";
import { pool } from "../src/db";

type StudentRow = {
  id: number;
  application_code: string;
  student_id_number: string;
  track_strand: string;
  grade_level: string;
};

async function queryRows(sql: string): Promise<StudentRow[]> {
  const [rows] = await pool.query(sql);
  return (Array.isArray(rows) ? rows : []) as StudentRow[];
}

async function main() {
  // Only STEM and HUMSS are valid strands. Any student_application record whose
  // track_strand is set to anything else is invalid and must be cleared so the
  // issuance profile validation treats it as not-yet-specified rather than
  // accepting an unsupported strand.
  const invalidStrands = await queryRows(
    `SELECT id, application_code, student_id_number, track_strand, grade_level
     FROM student_applications
     WHERE track_strand IS NOT NULL AND TRIM(track_strand) <> ''
       AND track_strand NOT IN ('STEM', 'HUMSS')`,
  );
  if (invalidStrands.length > 0) {
    await pool.query(
      `UPDATE student_applications
       SET track_strand = NULL
       WHERE track_strand IS NOT NULL AND TRIM(track_strand) <> ''
         AND track_strand NOT IN ('STEM', 'HUMSS')`,
    );
    console.log(
      `Cleared invalid track_strand on ${invalidStrands.length} student application record(s):`,
    );
    for (const row of invalidStrands) {
      console.log(`  - ${row.application_code} (id ${row.id}): strand was "${row.track_strand}"`);
    }
  } else {
    console.log("No invalid track_strand values found.");
  }

  // Report records missing required identifying values so they can be reviewed
  // by an administrator. These cannot be auto-corrected because there is no
  // source of truth for a student's email or grade level.
  const missingEmails = await queryRows(
    `SELECT id, application_code, student_id_number
     FROM student_applications
     WHERE email IS NULL OR TRIM(email) = ''`,
  );
  if (missingEmails.length > 0) {
    console.log(
      `${missingEmails.length} record(s) have no email set and require manual review:`,
    );
    for (const row of missingEmails) {
      console.log(`  - ${row.application_code} (id ${row.id}, ${row.student_id_number})`);
    }
  } else {
    console.log("All records have an email set.");
  }

  const missingGrades = await queryRows(
    `SELECT id, application_code, student_id_number, grade_level
     FROM student_applications
     WHERE grade_level IS NULL OR TRIM(grade_level) = ''`,
  );
  if (missingGrades.length > 0) {
    console.log(
      `${missingGrades.length} record(s) have no grade level set and require manual review:`,
    );
    for (const row of missingGrades) {
      console.log(`  - ${row.application_code} (id ${row.id}, ${row.student_id_number}): grade was "${row.grade_level}"`);
    }
  } else {
    console.log("All records have a grade level set.");
  }

  console.log("Invalid student record fix complete.");
}

main()
  .catch((error) => {
    console.error("Invalid student record fix failed:", error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await pool.end();
  });
