export type RepairCounts = {
  unsupportedStrands: number;
  missingEmails: number;
  missingGrades: number;
};

export type RepairOptions = { apply: boolean };

export interface RepairDatabase {
  count(sql: string): Promise<number>;
  transaction<T>(work: (tx: { clearUnsupportedStrands(): Promise<number> }) => Promise<T>): Promise<T>;
}

export interface RepairTransactionConnection {
  beginTransaction(): Promise<void>;
  commit(): Promise<void>;
  rollback(): Promise<void>;
  release(): void;
}

export async function withRepairTransaction<T>(
  connection: RepairTransactionConnection,
  work: () => Promise<T>,
): Promise<T> {
  try {
    await connection.beginTransaction();
    const result = await work();
    await connection.commit();
    return result;
  } catch (error) {
    try {
      await connection.rollback();
    } catch {
      // Preserve the operation error.
    }
    throw error;
  } finally {
    connection.release();
  }
}

const UNSUPPORTED_STRANDS = `track_strand IS NOT NULL AND TRIM(track_strand) <> ''
  AND track_strand NOT IN ('STEM', 'HUMSS')`;

export function parseRepairArgs(args: string[]): RepairOptions {
  if (args.some((arg) => arg !== "--apply")) {
    throw new Error("Unknown repair option. The only supported option is --apply.");
  }
  if (args.filter((arg) => arg === "--apply").length > 1) {
    throw new Error("The --apply option may be supplied only once.");
  }
  return { apply: args.includes("--apply") };
}

export async function runStudentRecordRepair(
  options: RepairOptions,
  db: RepairDatabase,
  log: (line: string) => void = console.log,
): Promise<RepairCounts> {
  const counts: RepairCounts = {
    unsupportedStrands: await db.count(
      `SELECT COUNT(*) AS count FROM student_applications WHERE ${UNSUPPORTED_STRANDS}`,
    ),
    missingEmails: await db.count(
      "SELECT COUNT(*) AS count FROM student_applications WHERE email IS NULL OR TRIM(email) = ''",
    ),
    missingGrades: await db.count(
      "SELECT COUNT(*) AS count FROM student_applications WHERE grade_level IS NULL OR TRIM(grade_level) = ''",
    ),
  };

  log(`Unsupported non-empty track_strand values to clear: ${counts.unsupportedStrands}`);
  log(`Records with missing email: ${counts.missingEmails}`);
  log(`Records with missing grade: ${counts.missingGrades}`);

  if (!options.apply) {
    log("Dry-run only. No database changes were made.");
    return counts;
  }

  const cleared = await db.transaction((tx) => tx.clearUnsupportedStrands());
  log(`Unsupported track_strand values cleared: ${cleared}`);
  log("Missing email and grade values were report-only and were not changed.");
  return { ...counts, unsupportedStrands: cleared };
}

export { UNSUPPORTED_STRANDS };
