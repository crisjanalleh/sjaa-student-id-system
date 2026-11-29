// Creates the test database if it does not already exist.
//
// Safety is delegated to the shared validator (scripts/validate-test-url.mjs):
// TEST_DATABASE_URL only, mysql: protocol, loopback host only, _test database
// name, explicit username required. Never connects to a remote MySQL server.
// Never logs credentials or complete connection strings.

import { createPool } from "mysql2/promise";
import { validateTestDatabaseUrl } from "./validate-test-url.mjs";

async function main() {
  const { parsed, dbName, host, username, password } = validateTestDatabaseUrl(
    process.env.TEST_DATABASE_URL,
  );

  // Connect to the mysql system database using the credentials from the
  // explicit test URL only. Host is loopback-validated by the shared validator.
  const adminPool = createPool({
    host,
    port: parsed.port ? Number(parsed.port) : 3306,
    user: username,
    password,
    database: "mysql",
  });

  let conn = null;
  let cleanupError = null;
  let originalError = null;

  try {
    conn = await adminPool.getConnection();
    try {
      // dbName is validated against an identifier regex by the shared validator,
      // so backtick interpolation is safe from SQL injection.
      await conn.query(`CREATE DATABASE IF NOT EXISTS \`${dbName}\``);
      console.log(`Created test database: ${dbName}`);
    } catch (err) {
      originalError = err;
      throw err;
    }
  } catch (err) {
    originalError = err;
    throw err;
  } finally {
    // Release the connection only if it was successfully acquired.
    if (conn !== null) {
      try {
        conn.release();
      } catch (err) {
        cleanupError = err;
      }
    }
    // Always end the pool.
    try {
      await adminPool.end();
    } catch (err) {
      if (cleanupError === null) {
        cleanupError = err;
      } else {
        cleanupError = new Error(
          `Cleanup failed: ${cleanupError.message}; also: ${err.message}`,
        );
      }
    }
    // Ensure a cleanup failure does not silently conceal the original error.
    if (originalError !== null) {
      if (cleanupError !== null) {
        throw new Error(
          `Original error: ${originalError.message}; cleanup also failed: ${cleanupError.message}`,
        );
      }
      throw originalError;
    }
    if (cleanupError !== null) {
      throw cleanupError;
    }
  }
}

main().catch((err) => {
  console.error("Failed to create test database:", err instanceof Error ? err.message : err);
  process.exit(1);
});
