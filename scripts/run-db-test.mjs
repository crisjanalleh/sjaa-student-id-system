// Generic safe bootstrap runner for DB-backed test suites.
//
// Guarantees the test process receives the validated TEST_DATABASE_URL before
// any module importing @/db is evaluated, by spawning the suite as a child
// process with DATABASE_URL and TEST_DATABASE_URL already set in its environment.
//
// Usage: node scripts/run-db-test.mjs tests/rate-limit.integration.test.ts
//
// Safety is delegated to the shared validator (scripts/validate-test-url.mjs).

import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { validateTestDatabaseUrl } from "./validate-test-url.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const tsxCli = path.join(root, "node_modules", "tsx", "dist", "cli.mjs");
const createTestDb = path.join(root, "scripts", "create-test-db.mjs");

function fail(message) {
  console.error(message);
  process.exit(1);
}

function spawnTsx(script, env, tsconfig) {
  const args = [];
  if (tsconfig) args.push("--tsconfig", tsconfig);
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
  const testFile = process.argv[2];
  if (!testFile) fail("Usage: node scripts/run-db-test.mjs <test-file>");

  const raw = process.env.TEST_DATABASE_URL;
  if (!raw) {
    fail("TEST_DATABASE_URL is required. Set it to a local MySQL test database (name must end in '_test').");
  }

  const { dbName, url } = validateTestDatabaseUrl(raw);
  const childEnv = { ...process.env, DATABASE_URL: url, TEST_DATABASE_URL: url };

  console.log(`[1/3] Ensuring test database exists (${dbName})...`);
  const createStatus = spawnTsx(createTestDb, childEnv);
  if (createStatus !== 0) fail(`Failed to ensure test database '${dbName}' exists (exit code ${createStatus}).`);

  console.log("[2/3] Applying migrations to test database...");
  const migrateStatus = spawnTsx(path.join(root, "scripts", "migrate-all.mjs"), childEnv);
  if (migrateStatus !== 0) fail(`Migrations failed against test database '${dbName}' (exit code ${migrateStatus}).`);

  console.log(`[3/3] Running ${testFile} against '${dbName}'...`);
  const testStatus = spawnTsx(path.join(root, testFile), childEnv, path.join(root, "tsconfig.integration.json"));
  process.exit(testStatus !== 0 ? testStatus : 0);
}

main();