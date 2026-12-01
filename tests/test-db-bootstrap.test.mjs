import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { runBatchIntegration } from "../scripts/run-batch-integration.mjs";
import { runDbTest } from "../scripts/run-db-test.mjs";

const root = path.resolve(".");
const validUrl = "mysql://test-user@127.0.0.1:3306/sjaa_id_system_test";
const parentDatabaseUrl = "mysql://parent@127.0.0.1:3306/sjaa_id_system";
const rateLimitTest = "tests/rate-limit.integration.test.ts";
const batchIntegrationTest = "tests/integration/batch-creation.integration.test.ts";
const runners = [
  {
    name: "batch integration runner",
    run: (options) => runBatchIntegration(options),
    testFile: batchIntegrationTest,
  },
  {
    name: "generic DB test runner",
    run: (options) => runDbTest(rateLimitTest, options),
    testFile: rateLimitTest,
  },
];

function makeSpawnSync(outcomes = []) {
  const calls = [];
  return {
    calls,
    spawnSync(command, args, options) {
      calls.push({ command, args, options });
      const outcome = outcomes.shift();
      if (outcome instanceof Error) throw outcome;
      return outcome ?? { status: 0, signal: null, error: null };
    },
  };
}

function stageOf({ args }) {
  const first = path.basename(args[0]);
  if (first === "create-test-db.mjs") return "database-create";
  if (first === "bin.cjs" && args[1] === "push") return "schema-push";
  if (first === "migrate-all.mjs") return "migrations";
  if (first === "cli.mjs") return "test";
  return "unknown";
}

for (const runner of runners) {
  test(`${runner.name}: creates schema, migrates, then tests with the validated URL`, () => {
    const spawn = makeSpawnSync();
    runner.run({
      env: {
        DATABASE_URL: parentDatabaseUrl,
        TEST_DATABASE_URL: validUrl,
      },
      spawnSync: spawn.spawnSync.bind(spawn),
    });

    assert.deepEqual(
      spawn.calls.map(stageOf),
      ["database-create", "schema-push", "migrations", "test"],
    );
    for (const call of spawn.calls) {
      assert.equal(call.command, process.execPath);
      assert.equal(call.options.env.DATABASE_URL, validUrl);
      assert.equal(call.options.env.TEST_DATABASE_URL, validUrl);
      assert.equal(call.options.cwd, root);
    }

    const schemaPush = spawn.calls[1];
    assert.equal(path.isAbsolute(schemaPush.args[0]), true);
    assert.equal(schemaPush.args[1], "push");
    const testArgs = spawn.calls[3].args;
    assert.equal(testArgs[1], "--tsconfig");
    assert.equal(testArgs[2], path.join(root, "tsconfig.integration.json"));
    assert.equal(testArgs[3], path.join(root, runner.testFile));
  });

  test(`${runner.name}: does not fall back to DATABASE_URL`, () => {
    const spawn = makeSpawnSync();
    assert.throws(
      () => runner.run({
        env: { DATABASE_URL: parentDatabaseUrl },
        spawnSync: spawn.spawnSync.bind(spawn),
      }),
      /TEST_DATABASE_URL is required/,
    );
    assert.equal(spawn.calls.length, 0);
  });

  test(`${runner.name}: rejects invalid and remote URLs before spawning`, () => {
    for (const testUrl of [
      "http://test-user@127.0.0.1:3306/sjaa_id_system_test",
      "mysql://test-user@db.example.com:3306/sjaa_id_system_test",
    ]) {
      const spawn = makeSpawnSync();
      assert.throws(
        () => runner.run({
          env: { DATABASE_URL: parentDatabaseUrl, TEST_DATABASE_URL: testUrl },
          spawnSync: spawn.spawnSync.bind(spawn),
        }),
      );
      assert.equal(spawn.calls.length, 0);
    }
  });

  test(`${runner.name}: stops after a failed schema push`, () => {
    const spawn = makeSpawnSync([{ status: 0 }, { status: 7, signal: null }]);
    assert.throws(
      () => runner.run({
        env: { TEST_DATABASE_URL: validUrl },
        spawnSync: spawn.spawnSync.bind(spawn),
      }),
      /Drizzle schema push failed \(exit code 7\)/,
    );
    assert.deepEqual(spawn.calls.map(stageOf), ["database-create", "schema-push"]);
  });

  test(`${runner.name}: stops after a failed migration`, () => {
    const spawn = makeSpawnSync([
      { status: 0 },
      { status: 0 },
      { status: 9, signal: null },
    ]);
    assert.throws(
      () => runner.run({
        env: { TEST_DATABASE_URL: validUrl },
        spawnSync: spawn.spawnSync.bind(spawn),
      }),
      /Database migrations failed \(exit code 9\)/,
    );
    assert.deepEqual(
      spawn.calls.map(stageOf),
      ["database-create", "schema-push", "migrations"],
    );
  });

  test(`${runner.name}: treats spawn errors and signal termination as failures`, () => {
    const thrownSpawn = makeSpawnSync([new Error("spawn unavailable")]);
    assert.throws(
      () => runner.run({
        env: { TEST_DATABASE_URL: validUrl },
        spawnSync: thrownSpawn.spawnSync.bind(thrownSpawn),
      }),
      /could not be started: spawn unavailable/,
    );
    assert.equal(thrownSpawn.calls.length, 1);

    const signaledSpawn = makeSpawnSync([
      { status: 0 },
      { status: null, signal: "SIGTERM" },
    ]);
    assert.throws(
      () => runner.run({
        env: { TEST_DATABASE_URL: validUrl },
        spawnSync: signaledSpawn.spawnSync.bind(signaledSpawn),
      }),
      /Drizzle schema push was terminated by signal SIGTERM/,
    );
    assert.deepEqual(signaledSpawn.calls.map(stageOf), ["database-create", "schema-push"]);

    const spawnError = makeSpawnSync([
      { status: null, signal: null, error: new Error("executable missing") },
    ]);
    assert.throws(
      () => runner.run({
        env: { TEST_DATABASE_URL: validUrl },
        spawnSync: spawnError.spawnSync.bind(spawnError),
      }),
      /could not be started: executable missing/,
    );
    assert.equal(spawnError.calls.length, 1);
  });
}
