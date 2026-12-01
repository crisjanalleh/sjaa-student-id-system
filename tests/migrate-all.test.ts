import assert from "node:assert/strict";
import test from "node:test";
import path from "node:path";
// The migration runner is a plain .mjs script (allowJs is false in tsconfig),
// so TypeScript has no declaration for it. The runtime contract is exercised
// through the typed stubs below.
// @ts-expect-error -- .mjs module without type declarations
import { resolveMigrationOrder, runMigrations } from "../scripts/migrate-all.mjs";

const SCRIPT_DIR = "/virtual/scripts";

type SpawnResult = {
  status: number | null;
  signal?: string | null;
  stdout?: string;
  stderr?: string;
  error?: Error;
};

type SpawnCall = {
  command: string;
  args: string[];
  options: unknown;
  file: string;
};

type SpawnStub = ((command: string, args: string[], options: unknown) => SpawnResult) & {
  calls: SpawnCall[];
};

type RunMigrationsOptions = {
  quiet?: boolean;
  scriptsDir?: string;
  migrationFiles?: string[];
  dependencies?: Record<string, string[]>;
  env?: NodeJS.ProcessEnv;
  spawnSync?: (command: string, args: string[], options: unknown) => SpawnResult;
  readdirSync?: (dir: string) => string[];
};

const runMigrationsTyped = runMigrations as (options?: RunMigrationsOptions) => boolean;
const resolveMigrationOrderTyped = resolveMigrationOrder as (
  files: string[],
  dependencies?: Record<string, string[]>,
) => string[];

function scriptPath(file: string): string {
  return path.join("scripts", file);
}

function fakeSpawn(results: Array<SpawnResult | (() => SpawnResult)>): SpawnStub {
  const calls: SpawnCall[] = [];
  const fn = ((command: string, args: string[], options: unknown): SpawnResult => {
    const file = args[args.length - 1];
    calls.push({ command, args, options, file });
    const next = results.length > 1 ? results.shift() : results[0];
    if (next === undefined) throw new Error("fakeSpawn ran out of scripted results");
    return typeof next === "function" ? next() : next;
  }) as SpawnStub;
  fn.calls = calls;
  return fn;
}

const ok = (stdout = "done"): SpawnResult => ({ status: 0, stdout, stderr: "" });

test("registered migrations obey dependencies and stable ordering", () => {
  const files = [
    "migrate-validation-reason-check.ts",
    "migrate-template-orientation.ts",
    "migrate-validation-card-snapshots.ts",
    "migrate-semester-validation-and-corrections.ts",
    "migrate-portrait-template.ts",
    "migrate-print-progress-foreign-key.ts",
    "migrate-print-run-identity.ts",
    "migrate-template-config-singleton.ts",
    "migrate-notification-acknowledgement.ts",
    "migrate-admin-profile-sharing.ts",
  ];
  const order = resolveMigrationOrderTyped(files);

  assert.ok(order.indexOf("migrate-template-orientation.ts") < order.indexOf("migrate-portrait-template.ts"));
  assert.ok(
    order.indexOf("migrate-semester-validation-and-corrections.ts") <
      order.indexOf("migrate-validation-card-snapshots.ts"),
  );
  assert.ok(
    order.indexOf("migrate-print-progress-foreign-key.ts") <
      order.indexOf("migrate-print-run-identity.ts"),
  );
  assert.ok(
    order.indexOf("migrate-semester-validation-and-corrections.ts") <
      order.indexOf("migrate-validation-reason-check.ts"),
  );
  assert.ok(
    order.indexOf("migrate-validation-card-snapshots.ts") <
      order.indexOf("migrate-validation-reason-check.ts"),
  );
  assert.deepEqual(
    resolveMigrationOrderTyped([
      "migrate-template-design.ts",
      "migrate-notification-acknowledgement.ts",
      "migrate-admin-profile-sharing.ts",
    ]),
    [
      "migrate-admin-profile-sharing.ts",
      "migrate-notification-acknowledgement.ts",
      "migrate-template-design.ts",
    ],
  );
});

test("independent migrations execute in deterministic order", () => {
  const spawn = fakeSpawn([ok("admin"), ok("notifications")]);
  const result = runMigrationsTyped({
    quiet: true,
    scriptsDir: SCRIPT_DIR,
    migrationFiles: [
      "migrate-notification-acknowledgement.ts",
      "migrate-admin-profile-sharing.ts",
    ],
    spawnSync: spawn,
  });

  assert.equal(result, true);
  assert.deepEqual(spawn.calls.map((call) => call.file), [
    scriptPath("migrate-admin-profile-sharing.ts"),
    scriptPath("migrate-notification-acknowledgement.ts"),
  ]);
});

test("missing dependencies fail before any migration executes", () => {
  const spawn = fakeSpawn([ok()]);
  const result = runMigrationsTyped({
    quiet: true,
    scriptsDir: SCRIPT_DIR,
    migrationFiles: ["migrate-portrait-template.ts"],
    spawnSync: spawn,
  });

  assert.equal(result, false);
  assert.equal(spawn.calls.length, 0);
});

test("dependency cycles fail before any migration executes", () => {
  const spawn = fakeSpawn([ok()]);
  const result = runMigrationsTyped({
    quiet: true,
    scriptsDir: SCRIPT_DIR,
    migrationFiles: ["migrate-a.ts", "migrate-b.ts"],
    dependencies: {
      "migrate-a.ts": ["migrate-b.ts"],
      "migrate-b.ts": ["migrate-a.ts"],
    },
    spawnSync: spawn,
  });

  assert.equal(result, false);
  assert.equal(spawn.calls.length, 0);
});

test("unknown migration files are rejected before execution", () => {
  const spawn = fakeSpawn([ok()]);
  const result = runMigrationsTyped({
    quiet: true,
    scriptsDir: SCRIPT_DIR,
    migrationFiles: ["migrate-unregistered.ts"],
    spawnSync: spawn,
  });

  assert.equal(result, false);
  assert.equal(spawn.calls.length, 0);
});

test("a failed migration prevents subsequent migrations from executing", () => {
  const spawn = fakeSpawn([
    ok("admin"),
    { status: 2, stdout: "partial", stderr: "failed hard" },
    ok("must not run"),
  ]);
  const result = runMigrationsTyped({
    quiet: true,
    scriptsDir: SCRIPT_DIR,
    migrationFiles: [
      "migrate-print-progress-foreign-key.ts",
      "migrate-notification-acknowledgement.ts",
      "migrate-admin-profile-sharing.ts",
    ],
    spawnSync: spawn,
  });

  assert.equal(result, false);
  assert.deepEqual(spawn.calls.map((call) => call.file), [
    scriptPath("migrate-admin-profile-sharing.ts"),
    scriptPath("migrate-notification-acknowledgement.ts"),
  ]);
});

test("a migration terminated by a signal is treated as failure", () => {
  const spawn = fakeSpawn([{ status: null, signal: "SIGKILL", stdout: "", stderr: "" }, ok()]);
  const result = runMigrationsTyped({
    quiet: true,
    scriptsDir: SCRIPT_DIR,
    migrationFiles: ["migrate-admin-profile-sharing.ts", "migrate-notification-acknowledgement.ts"],
    spawnSync: spawn,
  });

  assert.equal(result, false);
  assert.equal(spawn.calls.length, 1);
});

test("a spawn result error is treated as failure and stops the run", () => {
  const spawn = fakeSpawn([{ status: 0, error: new Error("ENOENT"), stdout: "", stderr: "" }, ok()]);
  const result = runMigrationsTyped({
    quiet: true,
    scriptsDir: SCRIPT_DIR,
    migrationFiles: ["migrate-admin-profile-sharing.ts", "migrate-notification-acknowledgement.ts"],
    spawnSync: spawn,
  });

  assert.equal(result, false);
  assert.equal(spawn.calls.length, 1);
});

test("a thrown spawnSync exception is caught and reported as failure", () => {
  const spawn = fakeSpawn([
    () => {
      throw new Error("spawn exploded");
    },
    ok(),
  ]);
  const result = runMigrationsTyped({
    quiet: true,
    scriptsDir: SCRIPT_DIR,
    migrationFiles: ["migrate-admin-profile-sharing.ts", "migrate-notification-acknowledgement.ts"],
    spawnSync: spawn,
  });

  assert.equal(result, false);
  assert.equal(spawn.calls.length, 1);
});

test("non-migration files are ignored and an empty migration set is a no-op", () => {
  const spawn = fakeSpawn([ok(), ok()]);
  const result = runMigrationsTyped({
    quiet: true,
    scriptsDir: SCRIPT_DIR,
    readdirSync: () => [
      "dev.mjs",
      "repair-invalid-student-records.ts",
      "migrate-notification-acknowledgement.ts",
      "migrate-admin-profile-sharing.ts",
    ],
    spawnSync: spawn,
  });

  assert.equal(result, true);
  assert.deepEqual(spawn.calls.map((call) => call.file), [
    scriptPath("migrate-admin-profile-sharing.ts"),
    scriptPath("migrate-notification-acknowledgement.ts"),
  ]);

  const emptySpawn = fakeSpawn([]);
  assert.equal(
    runMigrationsTyped({
      quiet: true,
      scriptsDir: SCRIPT_DIR,
      readdirSync: () => [],
      spawnSync: emptySpawn,
    }),
    true,
  );
  assert.equal(emptySpawn.calls.length, 0);
});
