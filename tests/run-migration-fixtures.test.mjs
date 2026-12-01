import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { runMigrationFixtures } from "../scripts/run-migration-fixtures.mjs";
import { validateTestDatabaseUrl } from "../scripts/validate-test-url.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const baseUrl = "mysql://fixture-user:s3cret%21token@127.0.0.1:3306/sjaa_fixture_test";
const parentDatabaseUrl = "mysql://app-user:app-secret@db.example.invalid/sjaa";

function captureOutput(action) {
  let stdout = "";
  let stderr = "";
  const originalStdoutWrite = process.stdout.write;
  const originalStderrWrite = process.stderr.write;
  process.stdout.write = (chunk, encoding, callback) => {
    stdout += Buffer.isBuffer(chunk) ? chunk.toString() : String(chunk);
    if (typeof encoding === "function") encoding();
    else if (typeof callback === "function") callback();
    return true;
  };
  process.stderr.write = (chunk, encoding, callback) => {
    stderr += Buffer.isBuffer(chunk) ? chunk.toString() : String(chunk);
    if (typeof encoding === "function") encoding();
    else if (typeof callback === "function") callback();
    return true;
  };
  try {
    return { result: action(), stdout: () => stdout, stderr: () => stderr };
  } finally {
    process.stdout.write = originalStdoutWrite;
    process.stderr.write = originalStderrWrite;
  }
}

test("fixture runner creates isolated databases and runs the integration fixture", () => {
  const calls = [];
  const captured = captureOutput(() => runMigrationFixtures({
    env: {
      ...process.env,
      TEST_DATABASE_URL: baseUrl,
      DATABASE_URL: parentDatabaseUrl,
    },
    spawnSync(command, args, options) {
      calls.push({ command, args, options });
      const { env } = options;
      return {
        status: 0,
        signal: null,
        stdout: [
          "subprocess output",
          env.DATABASE_URL,
          env.TEST_DATABASE_URL,
          env.MIGRATION_FIXTURE_DATABASE_URL || "",
          env.MIGRATION_SCHEMA_PUSH_DATABASE_URL || "",
          env.MIGRATION_FIXTURE_DATABASE_URL ? "" : "fixture-user",
          env.MIGRATION_FIXTURE_DATABASE_URL ? "" : "s3cret!token",
        ].join(" "),
        stderr: `diagnostic ${env.TEST_DATABASE_URL} ${env.MIGRATION_FIXTURE_DATABASE_URL || ""}`,
      };
    },
  }));

  assert.deepEqual(captured.result, ["legacy", "schemaPush"]);
  assert.equal(calls.length, 3);
  assert.equal(calls[0].command, process.execPath);
  assert.equal(calls[1].command, process.execPath);
  assert.equal(calls[2].command, process.execPath);
  assert.equal(calls[0].args[0], path.join(root, "scripts", "create-test-db.mjs"));
  assert.equal(calls[1].args[0], path.join(root, "scripts", "create-test-db.mjs"));
  assert.deepEqual(calls[2].args, [
    "--test",
    path.join(root, "tests", "migration-integrity.integration.test.mjs"),
  ]);

  const base = validateTestDatabaseUrl(baseUrl);
  const legacy = validateTestDatabaseUrl(calls[2].options.env.MIGRATION_FIXTURE_DATABASE_URL);
  const schemaPush = validateTestDatabaseUrl(calls[2].options.env.MIGRATION_SCHEMA_PUSH_DATABASE_URL);
  assert.notEqual(legacy.dbName, schemaPush.dbName);
  for (const target of [legacy, schemaPush]) {
    assert.equal(target.host, "127.0.0.1");
    assert.ok(target.dbName.endsWith("_test"));
    assert.notEqual(target.dbName, base.dbName);
    assert.equal(target.username, base.username);
    assert.equal(target.password, base.password);
  }

  for (const call of calls.slice(0, 2)) {
    assert.equal(call.options.env.DATABASE_URL, call.options.env.TEST_DATABASE_URL);
    const target = validateTestDatabaseUrl(call.options.env.TEST_DATABASE_URL);
    assert.ok(target.dbName.endsWith("_test"));
    assert.equal(target.host, "127.0.0.1");
    assert.equal(target.username, base.username);
    assert.equal(target.password, base.password);
  }
  assert.equal(calls[0].options.env.DATABASE_URL, calls[0].options.env.TEST_DATABASE_URL);
  assert.equal(calls[1].options.env.DATABASE_URL, calls[1].options.env.TEST_DATABASE_URL);
  assert.equal(calls[2].options.env.DATABASE_URL, baseUrl);
  assert.equal(calls[2].options.env.TEST_DATABASE_URL, baseUrl);
  assert.notEqual(calls[0].options.env.DATABASE_URL, parentDatabaseUrl);
  assert.notEqual(calls[1].options.env.DATABASE_URL, parentDatabaseUrl);

  const output = captured.stdout() + captured.stderr();
  for (const secret of [
    baseUrl,
    "fixture-user",
    "s3cret!token",
    "s3cret%21token",
    calls[0].options.env.DATABASE_URL,
    calls[1].options.env.DATABASE_URL,
  ]) {
    assert.ok(!output.includes(secret), `subprocess output leaked ${secret}`);
  }
  assert.match(output, /subprocess output/);
});

test("fixture runner stops after a child process fails", () => {
  const calls = [];
  assert.throws(
    () => runMigrationFixtures({
      env: { TEST_DATABASE_URL: baseUrl },
      spawnSync(command, args, options) {
        calls.push({ command, args, options });
        return { status: 1, signal: null, stdout: "", stderr: "failed" };
      },
    }),
    /failed \(exit code 1\)/,
  );
  assert.equal(calls.length, 1);
});

test("fixture runner rejects missing or invalid TEST_DATABASE_URL before spawning", () => {
  for (const env of [
    { DATABASE_URL: parentDatabaseUrl },
    { TEST_DATABASE_URL: "mysql://user:password@192.0.2.10/sjaa_test" },
  ]) {
    let spawnCount = 0;
    assert.throws(
      () => runMigrationFixtures({
        env,
        spawnSync: () => {
          spawnCount += 1;
          return { status: 0, signal: null, stdout: "", stderr: "" };
        },
      }),
    );
    assert.equal(spawnCount, 0);
  }
});
