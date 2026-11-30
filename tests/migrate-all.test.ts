import assert from "node:assert/strict";
import test from "node:test";
import path from "node:path";
// The migration runner is a plain .mjs script (allowJs is false in tsconfig),
// so TypeScript has no declaration for it. The runtime contract is exercised
// through the typed stubs below.
// @ts-expect-error -- .mjs module without type declarations
import { runMigrations } from "../scripts/migrate-all.mjs";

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
  spawnSync?: (command: string, args: string[], options: unknown) => SpawnResult;
  readdirSync?: (dir: string) => string[];
};

const runMigrationsTyped = runMigrations as (options?: RunMigrationsOptions) => boolean;

function names(files: string[]): string[] {
  return files.map((name) => name);
}

// Build the path the runner passes to spawnSync (path.join("scripts", file)).
function scriptPath(file: string): string {
  return path.join("scripts", file);
}

// A spawnSync stub that records every invocation and returns scripted results.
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

test("all migrations succeed returns true and runs every script in order", () => {
  const files = names(["migrate-b.ts", "migrate-a.ts", "migrate-c.ts"]);
  const spawn = fakeSpawn([ok("a"), ok("b"), ok("c")]);
  const readdir = () => files;

  const result = runMigrationsTyped({
    quiet: true,
    scriptsDir: SCRIPT_DIR,
    spawnSync: spawn,
    readdirSync: readdir,
  });

  assert.equal(result, true);
  // Sorted alphabetically: a, b, c.
  assert.deepEqual(spawn.calls.map((call) => call.file), [
    scriptPath("migrate-a.ts"),
    scriptPath("migrate-b.ts"),
    scriptPath("migrate-c.ts"),
  ]);
});

test("first migration failing returns false and stops immediately", () => {
  const files = names(["migrate-a.ts", "migrate-b.ts", "migrate-c.ts"]);
  const spawn = fakeSpawn([
    { status: 1, stdout: "", stderr: "boom" },
    ok("b"),
    ok("c"),
  ]);
  const readdir = () => files;

  const result = runMigrationsTyped({
    quiet: true,
    scriptsDir: SCRIPT_DIR,
    spawnSync: spawn,
    readdirSync: readdir,
  });

  assert.equal(result, false);
  // Only the first script ran.
  assert.equal(spawn.calls.length, 1);
  assert.equal(spawn.calls[0].file, scriptPath("migrate-a.ts"));
});

test("subsequent migrations do not execute after a failure", () => {
  const files = names(["migrate-a.ts", "migrate-b.ts", "migrate-c.ts"]);
  const spawn = fakeSpawn([
    ok("a"),
    { status: 2, stdout: "partial", stderr: "failed hard" },
    ok("c"),
  ]);
  const readdir = () => files;

  const result = runMigrationsTyped({
    quiet: true,
    scriptsDir: SCRIPT_DIR,
    spawnSync: spawn,
    readdirSync: readdir,
  });

  assert.equal(result, false);
  assert.deepEqual(spawn.calls.map((call) => call.file), [
    scriptPath("migrate-a.ts"),
    scriptPath("migrate-b.ts"),
  ]);
});

test("a migration terminated by a signal (null status) is treated as failure", () => {
  const files = names(["migrate-a.ts", "migrate-b.ts"]);
  const spawn = fakeSpawn([
    { status: null, signal: "SIGKILL", stdout: "", stderr: "" },
    ok("b"),
  ]);
  const readdir = () => files;

  const result = runMigrationsTyped({
    quiet: true,
    scriptsDir: SCRIPT_DIR,
    spawnSync: spawn,
    readdirSync: readdir,
  });

  assert.equal(result, false);
  assert.equal(spawn.calls.length, 1);
});

test("a spawn error (result.error) is treated as failure and stops the run", () => {
  const files = names(["migrate-a.ts", "migrate-b.ts"]);
  const spawn = fakeSpawn([
    { status: 0, error: new Error("ENOENT"), stdout: "", stderr: "" },
    ok("b"),
  ]);
  const readdir = () => files;

  const result = runMigrationsTyped({
    quiet: true,
    scriptsDir: SCRIPT_DIR,
    spawnSync: spawn,
    readdirSync: readdir,
  });

  assert.equal(result, false);
  assert.equal(spawn.calls.length, 1);
});

test("a thrown spawnSync exception is caught and reported as failure", () => {
  const files = names(["migrate-a.ts", "migrate-b.ts"]);
  const spawn = fakeSpawn([
    () => {
      throw new Error("spawn exploded");
    },
    ok("b"),
  ]);
  const readdir = () => files;

  const result = runMigrationsTyped({
    quiet: true,
    scriptsDir: SCRIPT_DIR,
    spawnSync: spawn,
    readdirSync: readdir,
  });

  assert.equal(result, false);
  assert.equal(spawn.calls.length, 1);
});

test("non-migration files are ignored", () => {
  const files = names([
    "migrate-a.ts",
    "dev.mjs",
    "share.mjs",
    "repair-invalid-student-records.ts",
    "migrate-b.ts",
  ]);
  const spawn = fakeSpawn([ok("a"), ok("b")]);
  const readdir = () => files;

  const result = runMigrationsTyped({
    quiet: true,
    scriptsDir: SCRIPT_DIR,
    spawnSync: spawn,
    readdirSync: readdir,
  });

  assert.equal(result, true);
  assert.deepEqual(spawn.calls.map((call) => call.file), [
    scriptPath("migrate-a.ts"),
    scriptPath("migrate-b.ts"),
  ]);
});

test("an empty migration set is a successful no-op", () => {
  const spawn = fakeSpawn([ok()]);
  const readdir = () => [] as string[];

  const result = runMigrationsTyped({
    quiet: true,
    scriptsDir: SCRIPT_DIR,
    spawnSync: spawn,
    readdirSync: readdir,
  });

  assert.equal(result, true);
  assert.equal(spawn.calls.length, 0);
});
