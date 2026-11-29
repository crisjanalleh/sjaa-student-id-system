// Creates the test database if it does not already exist.
//
// Safety rules:
//  - Reads ONLY TEST_DATABASE_URL (never falls back to DATABASE_URL).
//  - mysql: protocol only, loopback host only (localhost, 127.0.0.1, ::1).
//  - Database name must end in _test and contain only safe identifier characters.
//  - Never connects to a remote MySQL server.
//  - Never logs credentials or complete connection strings.

import { createPool } from "mysql2/promise";

const ALLOWED_HOSTS = new Set(["localhost", "127.0.0.1", "::1"]);
const TEST_DB_SUFFIX = "_test";
const IDENTIFIER_RE = /^[A-Za-z0-9_]+$/;

function fail(message) {
  console.error(message);
  process.exit(1);
}

async function main() {
  const raw = process.env.TEST_DATABASE_URL;
  if (!raw || typeof raw !== "string") {
    fail("TEST_DATABASE_URL is required. Set it to a local MySQL test database (name must end in '_test').");
  }

  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    fail("TEST_DATABASE_URL is malformed and could not be parsed as a URL.");
  }

  if (parsed.protocol !== "mysql:") {
    fail(`TEST_DATABASE_URL must use the mysql: protocol (got ${parsed.protocol}).`);
  }

  const host = parsed.hostname.toLowerCase();
  if (!ALLOWED_HOSTS.has(host)) {
    fail(`Remote MySQL hosts are not permitted for test setup (host: ${host}).`);
  }

  const pathname = parsed.pathname || "";
  const dbName = decodeURIComponent(pathname.slice(1));
  if (!dbName) {
    fail("TEST_DATABASE_URL must name a database.");
  }
  if (!dbName.endsWith(TEST_DB_SUFFIX)) {
    fail(`Test database name must end with '${TEST_DB_SUFFIX}' (got ${dbName}).`);
  }
  if (!IDENTIFIER_RE.test(dbName)) {
    fail(`Test database name contains unsafe characters: ${dbName}`);
  }

  // Connect to the mysql system database using the credentials from the
  // explicit test URL only. Host is loopback-validated above.
  const adminPool = createPool({
    host: parsed.hostname,
    port: parsed.port ? Number(parsed.port) : 3306,
    user: parsed.username ? decodeURIComponent(parsed.username) : "root",
    password: parsed.password ? decodeURIComponent(parsed.password) : "",
    database: "mysql",
  });

  const conn = await adminPool.getConnection();
  try {
    // dbName is validated against IDENTIFIER_RE above, so backtick interpolation
    // is safe from SQL injection.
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
