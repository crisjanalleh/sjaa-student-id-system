// Safe runner for the login/setup fail-closed suite.
//
// Guarantees the test process receives the validated TEST_DATABASE_URL before
// any module importing @/db or the route modules is evaluated, by spawning the
// suite as a child process with DATABASE_URL and TEST_DATABASE_URL already set
// in its environment, plus the production-mode values the config singleton
// requires at module load time.
//
// Usage: node scripts/run-login-setup-fail-closed.mjs tests/login-setup-fail-closed.test.ts
//
// Prerequisite: a local MySQL test database (name ending in '_test') must already
// be provisioned and contain the `rate_limits` table. This runner intentionally
// does NOT create the database or apply the migration chain, because
// migrate-admin-profile-sharing.ts fails against a clean test database
// (see the separate Stage 02 bootstrap issue). The test must still fail safely
// and clearly when the database URL is absent or invalid.
//
// Safety is delegated to the shared validator (scripts/validate-test-url.mjs):
// it reads/validates ONLY TEST_DATABASE_URL (never DATABASE_URL), requires
// loopback host, mysql: protocol, a _test database name, and an explicit
// username, and never logs credentials.

import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { validateTestDatabaseUrl } from "./validate-test-url.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const tsxCli = path.join(root, "node_modules", "tsx", "dist", "cli.mjs");
const integrationTsconfig = path.join(root, "tsconfig.integration.json");

// Test-only, non-secret constants used only by this test runner. Never commit
// real secrets; these values are meaningless outside local test execution.
const TEST_APP_SECRET =
  "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
const TEST_SETUP_SECRET = "sjaa-test-setup-secret-do-not-use-in-production";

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
  if (!testFile) fail("Usage: node scripts/run-login-setup-fail-closed.mjs <test-file>");

  const raw = process.env.TEST_DATABASE_URL;
  // Never fall back to DATABASE_URL. Only TEST_DATABASE_URL is authoritative.
  if (!raw) {
    fail("TEST_DATABASE_URL is required. Set it to a local MySQL test database (name must end in '_test').");
  }

  const { dbName, url } = validateTestDatabaseUrl(raw);

  // Child process environment: DATABASE_URL and TEST_DATABASE_URL both point to
  // the validated local _test URL, set before any module importing @/db or the
  // route modules is evaluated. Production-mode values enable the config
  // singleton's production path (fail-closed behavior) at module load time.
  const childEnv = {
    ...process.env,
    NODE_ENV: "production",
    TRUSTED_PROXY: "false",
    APP_SECRET: TEST_APP_SECRET,
    SETUP_SECRET: TEST_SETUP_SECRET,
    DATABASE_URL: url,
    TEST_DATABASE_URL: url,
  };

  console.log(`[1/1] Running ${testFile} against '${dbName}' (production mode, fail-closed)...`);
  const testStatus = spawnTsx(path.join(root, testFile), childEnv, integrationTsconfig);
  process.exit(testStatus !== 0 ? testStatus : 0);
}

main();
