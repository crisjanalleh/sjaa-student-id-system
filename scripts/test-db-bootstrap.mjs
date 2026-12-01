import { spawnSync as defaultSpawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { validateTestDatabaseUrl } from "./validate-test-url.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function runStep(spawnSync, rootDir, env, label, args) {
  let result;
  try {
    result = spawnSync(process.execPath, args, {
      cwd: rootDir,
      env,
      stdio: "inherit",
    });
  } catch (error) {
    throw new Error(
      `${label} could not be started: ${error instanceof Error ? error.message : error}`,
    );
  }

  if (result.error) {
    throw new Error(`${label} could not be started: ${result.error.message}`);
  }
  if (result.status === null) {
    throw new Error(`${label} was terminated by signal ${result.signal ?? "unknown"}.`);
  }
  if (result.status !== 0) {
    throw new Error(`${label} failed (exit code ${result.status}).`);
  }
}

export function runTestDatabaseBootstrap({
  testFile,
  env = process.env,
  spawnSync = defaultSpawnSync,
  rootDir = root,
}) {
  if (!testFile) {
    throw new Error("A database-backed test file is required.");
  }

  const rawTestUrl = env.TEST_DATABASE_URL;
  if (!rawTestUrl) {
    throw new Error(
      "TEST_DATABASE_URL is required. Set it to a local MySQL test database (name must end in '_test').",
    );
  }

  const { dbName, host, url } = validateTestDatabaseUrl(rawTestUrl);
  const childEnv = {
    ...env,
    DATABASE_URL: url,
    TEST_DATABASE_URL: url,
  };
  const tsxCli = path.join(rootDir, "node_modules", "tsx", "dist", "cli.mjs");
  const drizzleKitCli = path.join(rootDir, "node_modules", "drizzle-kit", "bin.cjs");
  const integrationTsconfig = path.join(rootDir, "tsconfig.integration.json");

  console.log(`[1/4] Ensuring isolated test database exists (${dbName} on ${host})...`);
  runStep(
    spawnSync,
    rootDir,
    childEnv,
    "Test database creation",
    [path.join(rootDir, "scripts", "create-test-db.mjs")],
  );

  console.log(`[2/4] Pushing baseline Drizzle schema to ${dbName}...`);
  runStep(
    spawnSync,
    rootDir,
    childEnv,
    "Drizzle schema push",
    [drizzleKitCli, "push"],
  );

  console.log(`[3/4] Applying additive migrations to ${dbName}...`);
  runStep(
    spawnSync,
    rootDir,
    childEnv,
    "Database migrations",
    [path.join(rootDir, "scripts", "migrate-all.mjs")],
  );

  console.log(`[4/4] Running ${testFile} against ${dbName}...`);
  runStep(
    spawnSync,
    rootDir,
    childEnv,
    "Database-backed test",
    [
      tsxCli,
      "--tsconfig",
      integrationTsconfig,
      path.resolve(rootDir, testFile),
    ],
  );

  return { dbName, host };
}
