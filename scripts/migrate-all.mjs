// Applies every pending database migration. Each migration checks the live
// schema first, so running them all on every start is safe and does nothing
// when the database is already up to date.
//
// Execution is fail-fast: the first migration that fails stops the run, no
// later migration is attempted, and runMigrations() returns false. The
// production `npm start` command relies on the non-zero exit code this
// produces to avoid serving traffic against a half-migrated database.
import { spawnSync as defaultSpawnSync } from "node:child_process";
import { readdirSync as defaultReaddirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const tsxCli = path.join(root, "node_modules", "tsx", "dist", "cli.mjs");
const MIGRATION_PATTERN = /^migrate-.+\.ts$/;

// Dependencies between migrations only; all other referenced tables are part
// of the installation's baseline schema.
export const MIGRATION_DEPENDENCIES = Object.freeze({
  "migrate-admin-profile-sharing.ts": [],
  "migrate-notification-acknowledgement.ts": [],
  "migrate-portrait-template.ts": ["migrate-template-orientation.ts"],
  "migrate-print-progress-foreign-key.ts": [],
  "migrate-print-run-identity.ts": ["migrate-print-progress-foreign-key.ts"],
  "migrate-semester-validation-and-corrections.ts": [],
  "migrate-session-expiry-indexes.ts": [],
  "migrate-student-signature.ts": [],
  "migrate-template-config-singleton.ts": [],
  "migrate-template-design.ts": [],
  "migrate-template-document-schema-version.ts": [],
  "migrate-template-orientation.ts": [],
  "migrate-validation-card-snapshots.ts": ["migrate-semester-validation-and-corrections.ts"],
  "migrate-validation-reason-check.ts": ["migrate-validation-card-snapshots.ts"],
});

const MAX_DETAIL_LINES = 3;

function tail(text) {
  return (text || "").trim().split("\n").slice(-MAX_DETAIL_LINES).join("\n");
}

export function resolveMigrationOrder(files, dependencies = MIGRATION_DEPENDENCIES) {
  const migrations = files.filter((name) => MIGRATION_PATTERN.test(name)).sort();
  const migrationSet = new Set(migrations);
  const unknown = migrations.filter(
    (name) => !Object.prototype.hasOwnProperty.call(dependencies, name),
  );
  if (unknown.length > 0) {
    throw new Error(`Unregistered migration file(s): ${unknown.join(", ")}.`);
  }

  const dependents = new Map(migrations.map((name) => [name, []]));
  const remainingDependencies = new Map();
  for (const migration of migrations) {
    const required = dependencies[migration];
    const missing = required.filter((dependency) => !migrationSet.has(dependency));
    if (missing.length > 0) {
      throw new Error(`${migration} is missing dependency file(s): ${missing.join(", ")}.`);
    }
    remainingDependencies.set(migration, required.length);
    for (const dependency of required) dependents.get(dependency).push(migration);
  }

  const ready = migrations.filter((name) => remainingDependencies.get(name) === 0);
  const ordered = [];
  while (ready.length > 0) {
    ready.sort();
    const migration = ready.shift();
    ordered.push(migration);
    for (const dependent of dependents.get(migration)) {
      const count = remainingDependencies.get(dependent) - 1;
      remainingDependencies.set(dependent, count);
      if (count === 0) ready.push(dependent);
    }
  }

  if (ordered.length !== migrations.length) {
    const cycle = migrations.filter((name) => remainingDependencies.get(name) > 0);
    throw new Error(`Migration dependency cycle detected: ${cycle.join(", ")}.`);
  }
  return ordered;
}

/**
 * Runs every registered `migrate-*.ts` script in stable dependency order.
 *
 * @param {object} [options]
 * @param {boolean} [options.quiet] Suppress per-migration success output.
 * @param {string} [options.scriptsDir] Directory to scan for migrations.
 * @param {string[]} [options.migrationFiles] Explicit migration set for fixture tests.
 * @param {Record<string, string[]>} [options.dependencies]
 * @param {NodeJS.ProcessEnv} [options.env]
 * @param {typeof import("node:child_process").spawnSync} [options.spawnSync]
 * @param {typeof import("node:fs").readdirSync} [options.readdirSync]
 * @returns {boolean} true only when every migration completed successfully.
 */
export function runMigrations(options = {}) {
  const {
    quiet = false,
    scriptsDir = path.join(root, "scripts"),
    migrationFiles,
    dependencies = MIGRATION_DEPENDENCIES,
    env = process.env,
    spawnSync = defaultSpawnSync,
    readdirSync = defaultReaddirSync,
  } = options;

  let files;
  try {
    files = resolveMigrationOrder(migrationFiles ?? readdirSync(scriptsDir), dependencies);
  } catch (error) {
    console.warn(`[db] Migration plan is invalid: ${error instanceof Error ? error.message : error}`);
    return fail();
  }

  for (const file of files) {
    let result;
    try {
      result = spawnSync(process.execPath, [tsxCli, path.join("scripts", file)], {
        cwd: root,
        encoding: "utf8",
        env,
      });
    } catch (error) {
      console.warn(
        `[db] ${file} could not be started: ${error instanceof Error ? error.message : error}`,
      );
      return fail();
    }

    if (result.error) {
      console.warn(
        `[db] ${file} could not be started: ${result.error.message}`,
      );
      return fail();
    }

    if (result.status === null || result.status !== 0) {
      const reason =
        result.status === null
          ? `terminated by signal ${result.signal ?? "unknown"}`
          : `exit code ${result.status}`;
      const detail = tail(`${result.stderr || ""}${result.stdout || ""}`);
      console.warn(`[db] ${file} did not complete (${reason}):${detail ? `\n${detail}` : ""}`);
      return fail();
    }

    if (!quiet && result.stdout && result.stdout.trim()) {
      console.log(`[db] ${result.stdout.trim().split("\n").pop()}`);
    }
  }

  console.log("[db] Database is up to date.");
  return true;
}

function fail() {
  console.warn(
    "[db] Migration failed. Check that the database is running and DATABASE_URL is correct in .env.",
  );
  return false;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exit(runMigrations() ? 0 : 1);
}