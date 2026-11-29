// Safe bootstrap runner for the batch-creation integration suite.
//
// Guarantees the test process receives the validated TEST_DATABASE_URL before
// any module importing @/db is evaluated, by spawning the suite as a child
// process with DATABASE_URL and TEST_DATABASE_URL already set in its environment.
//
// Safety rules:
//  - Reads ONLY TEST_DATABASE_URL (never falls back to DATABASE_URL).
//  - mysql: protocol only, loopback host only, database name must end in _test.
//  - Never logs credentials or complete connection strings.
//  - Propagates all non-zero exit codes.

import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const tsxCli = path.join(root, "node_modules", "tsx", "dist", "cli.mjs");
const createTestDb = path.join(root, "scripts", "create-test-db.mjs");
const integrationTest = path.join(root, "tests", "integration", "batch-creation.integration.test.ts");
const integrationTsconfig = path.join(root, "tsconfig.integration.json");

const ALLOWED_HOSTS = new Set(["localhost", "127.0.0.1", "::1"]);
const TEST_DB_SUFFIX = "_test";

function fail(message) {
  console.error(message);
  process.exit(1);
}

function validateTestDatabaseUrl(raw) {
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
  if (!/^[A-Za-z0-9_]+$/.test(dbName)) {
    fail(`Test database name contains unsafe characters: ${dbName}`);
  }

  // Safe diagnostic output only: host and database name, no credentials.
  console.log(`Validated test database target: ${dbName} on ${host}`);

  return { parsed, dbName, url: raw };
}

function spawnTsx(script, env, tsconfig) {
  const args = [];
  if (tsconfig) {
    args.push("--tsconfig", tsconfig);
  }
  args.push(script);
  const result = spawnSync(process.execPath, [tsxCli, ...args], {
    cwd: root,
    env,
    stdio: "inherit",
    encoding: "utf8",
  });
  if (result.error) {
    console.error(`Could not start ${script}: ${result.error.message}`);
    process.exit(1);
  }
  if (result.status === null) {
    console.error(`${script} was terminated by signal ${result.signal ?? "unknown"}`);
    process.exit(1);
  }
  return result.status;
}

function main() {
  const raw = process.env.TEST_DATABASE_URL;

  // Never fall back to an existing DATABASE_URL. Only TEST_DATABASE_URL is
  // authoritative for the test process.
  if (!raw) {
    fail("TEST_DATABASE_URL is required. Set it to a local MySQL test database (name must end in '_test').");
  }

  const { dbName, url } = validateTestDatabaseUrl(raw);

  // Child process environment: DATABASE_URL is set exactly to the validated
  // test URL BEFORE any module importing @/db is evaluated. TEST_DATABASE_URL
  // is passed through as well. The parent's DATABASE_URL (if any) is overridden
  // and never used for test operations.
  const childEnv = { ...process.env, DATABASE_URL: url, TEST_DATABASE_URL: url };

  // Step 1/3: Create the test database if needed (localhost only, _test name).
  console.log("[1/3] Ensuring test database exists...");
  const createStatus = spawnTsx(createTestDb, childEnv);
  if (createStatus !== 0) {
    fail(`Failed to ensure test database '${dbName}' exists (exit code ${createStatus}).`);
  }

  // Step 2/3: Apply the project's migrations against exactly this test database.
  // DATABASE_URL is overridden in childEnv, so migrations never run against the
  // original DATABASE_URL.
  console.log("[2/3] Applying migrations to test database...");
  const migrateStatus = spawnTsx(path.join(root, "scripts", "migrate-all.mjs"), childEnv);
  if (migrateStatus !== 0) {
    fail(`Migrations failed against test database '${dbName}' (exit code ${migrateStatus}).`);
  }

  // Step 3/3: Launch the integration suite. The child inherits DATABASE_URL and
  // TEST_DATABASE_URL, so @/db connects to the isolated test database at module
  // initialization time.
  console.log(`[3/3] Running batch-creation integration suite against '${dbName}'...`);
  const testStatus = spawnTsx(integrationTest, childEnv, integrationTsconfig);

  process.exit(testStatus !== 0 ? testStatus : 0);
}

main();
