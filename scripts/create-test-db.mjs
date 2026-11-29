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

  const conn = await adminPool.getConnection();
  try {
    // dbName is validated against an identifier regex by the shared validator,
    // so backtick interpolation is safe from SQL injection.
    await conn.query(`CREATE DATABASE IF NOT EXISTS \`${dbName}\``);
    console.log(`Created test database: ${dbName}`);
  } finally {
    conn.release();
    await adminPool.end();
  }
}

main().catch((err) => {
  console.error("Failed to create test database:", err instanceof Error ? err.message : err);
  process.exit(1);
});
