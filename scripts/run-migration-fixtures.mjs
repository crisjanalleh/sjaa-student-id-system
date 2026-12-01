import { randomBytes } from "node:crypto";
import { spawnSync as defaultSpawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { validateTestDatabaseUrl } from "./validate-test-url.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function redact(text, secrets) {
  let output = text || "";
  for (const secret of secrets.filter(Boolean).sort((a, b) => b.length - a.length)) {
    output = output.replaceAll(secret, "[redacted]");
  }
  return output;
}

function runStep(spawnSync, label, args, env, secrets) {
  let result;
  try {
    result = spawnSync(process.execPath, args, {
      cwd: root,
      env,
      encoding: "utf8",
    });
  } catch (error) {
    throw new Error(`${label} could not be started: ${redact(String(error), secrets)}`);
  }
  if (result.error) {
    throw new Error(`${label} could not be started: ${redact(result.error.message, secrets)}`);
  }
  if (result.stdout) process.stdout.write(redact(result.stdout, secrets));
  if (result.stderr) process.stderr.write(redact(result.stderr, secrets));
  if (result.status === null) {
    throw new Error(`${label} was terminated by signal ${result.signal ?? "unknown"}.`);
  }
  if (result.status !== 0) {
    throw new Error(`${label} failed (exit code ${result.status}).`);
  }
}

function fixtureUrl(baseUrl, dbName) {
  const parsed = new URL(baseUrl);
  parsed.pathname = `/${dbName}`;
  return parsed.toString();
}

export function runMigrationFixtures({ env = process.env, spawnSync = defaultSpawnSync } = {}) {
  if (!env.TEST_DATABASE_URL) {
    throw new Error(
      "TEST_DATABASE_URL is required. Set it to a local MySQL test database (name must end in '_test').",
    );
  }
  const base = validateTestDatabaseUrl(env.TEST_DATABASE_URL);
  const runId = randomBytes(10).toString("hex");
  const fixtureDatabases = {
    legacy: fixtureUrl(base.url, `sjaa_migration_${runId}_legacy_test`),
    schemaPush: fixtureUrl(base.url, `sjaa_migration_${runId}_push_test`),
  };
  const secrets = [
    base.url,
    base.username,
    base.password,
    base.parsed.username,
    base.parsed.password,
    ...Object.values(fixtureDatabases),
  ];
  for (const [label, url] of Object.entries(fixtureDatabases)) {
    const target = validateTestDatabaseUrl(url);
    if (target.host !== base.host || target.username !== base.username || target.password !== base.password) {
      throw new Error(`Derived ${label} fixture URL did not preserve the validated local connection target.`);
    }
  }

  const createDbScript = path.join(root, "scripts", "create-test-db.mjs");
  for (const [label, url] of Object.entries(fixtureDatabases)) {
    console.log(`Creating isolated ${label} migration fixture database...`);
    runStep(spawnSync, `${label} fixture database creation`, [createDbScript], {
      ...env,
      DATABASE_URL: url,
      TEST_DATABASE_URL: url,
    }, secrets);
  }

  const testEnv = {
    ...env,
    DATABASE_URL: base.url,
    TEST_DATABASE_URL: base.url,
    MIGRATION_FIXTURE_DATABASE_URL: fixtureDatabases.legacy,
    MIGRATION_SCHEMA_PUSH_DATABASE_URL: fixtureDatabases.schemaPush,
  };
  runStep(
    spawnSync,
    "Migration fixture integration tests",
    ["--test", path.join(root, "tests", "migration-integrity.integration.test.mjs")],
    testEnv,
    secrets,
  );
  console.log("Isolated migration fixture databases are retained; no database was dropped.");
  return Object.keys(fixtureDatabases);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    runMigrationFixtures();
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}
