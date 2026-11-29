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

const MAX_DETAIL_LINES = 3;

function tail(text) {
  return (text || "").trim().split("\n").slice(-MAX_DETAIL_LINES).join("\n");
}

/**
 * Runs every `migrate-*.ts` script in dependency (alphabetical) order.
 *
 * @param {object} [options]
 * @param {boolean} [options.quiet] Suppress per-migration success output.
 * @param {string} [options.scriptsDir] Directory to scan for migrations.
 * @param {typeof import("node:child_process").spawnSync} [options.spawnSync]
 * @param {typeof import("node:fs").readdirSync} [options.readdirSync]
 * @returns {boolean} true only when every migration completed successfully.
 */
export function runMigrations(options = {}) {
  const {
    quiet = false,
    scriptsDir = path.join(root, "scripts"),
    spawnSync = defaultSpawnSync,
    readdirSync = defaultReaddirSync,
  } = options;

  const files = readdirSync(scriptsDir)
    .filter((name) => MIGRATION_PATTERN.test(name))
    .sort();

  for (const file of files) {
    let result;
    try {
      result = spawnSync(process.execPath, [tsxCli, path.join("scripts", file)], {
        cwd: root,
        encoding: "utf8",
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