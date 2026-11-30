import "dotenv/config";
import type { PoolConnection } from "mysql2/promise";
import { parseRepairArgs, runStudentRecordRepair, UNSUPPORTED_STRANDS, withRepairTransaction } from "../src/lib/student-record-repair";

async function main() {
  const options = parseRepairArgs(process.argv.slice(2));
  const { pool } = await import("../src/db");
  try {
    async function count(sql: string): Promise<number> {
      const [rows] = await pool.query(sql);
      const row = (Array.isArray(rows) ? rows[0] : undefined) as
        | { count?: number | string }
        | undefined;
      return Number(row?.count ?? 0);
    }

    async function inTransaction<T>(work: (connection: PoolConnection) => Promise<T>): Promise<T> {
      const connection = await pool.getConnection();
      return withRepairTransaction(connection, () => work(connection));
    }

    await runStudentRecordRepair(options, {
      count,
      transaction: (work) =>
        inTransaction(async (connection) =>
          work({
            async clearUnsupportedStrands() {
              const [result] = await connection.query(
                `UPDATE student_applications SET track_strand = NULL WHERE ${UNSUPPORTED_STRANDS}`,
              );
              return Number((result as { affectedRows?: number }).affectedRows ?? 0);
            },
          }),
        ),
    });
  } finally {
    await pool.end();
  }
}

main()
  .catch((error) => {
    // Error messages can contain driver details; emit only a generic failure.
    console.error(error instanceof Error && error.message.startsWith("Unknown repair option")
      ? error.message
      : "Student record repair failed. No row-level details were logged.");
    process.exitCode = 1;
  });
