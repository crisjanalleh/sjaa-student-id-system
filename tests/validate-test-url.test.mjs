import assert from "node:assert/strict";
import test from "node:test";
import { validateTestDatabaseUrl, normalizeHost } from "../scripts/validate-test-url.mjs";

function assertThrowsInvalid(fn) {
  assert.throws(fn, (err) => {
    assert.ok(err instanceof Error);
    return true;
  });
}

test("normalizeHost: localhost passed through", () => {
  assert.equal(normalizeHost("localhost"), "localhost");
});

test("normalizeHost: IPv4 passed through", () => {
  assert.equal(normalizeHost("127.0.0.1"), "127.0.0.1");
});

test("normalizeHost: bracketed IPv6 ::1 normalized", () => {
  assert.equal(normalizeHost("[::1]"), "::1");
});

test("normalizeHost: non-loopback IPv6 rejected by validator", async () => {
  assert.throws(
    () => validateTestDatabaseUrl("mysql://dbuser@[2001:db8::1]:3306/sjaa_id_system_test"),
    /Remote MySQL hosts are not permitted/,
  );
});

test("validateTestDatabaseUrl: localhost accepted", async () => {
  const result = validateTestDatabaseUrl("mysql://dbuser@localhost:3306/sjaa_id_system_test");
  assert.equal(result.dbName, "sjaa_id_system_test");
  assert.equal(result.host, "localhost");
  assert.equal(result.username, "dbuser");
});

test("validateTestDatabaseUrl: 127.0.0.1 accepted", async () => {
  const result = validateTestDatabaseUrl("mysql://dbuser@127.0.0.1:3306/sjaa_id_system_test");
  assert.equal(result.dbName, "sjaa_id_system_test");
  assert.equal(result.host, "127.0.0.1");
});

test("validateTestDatabaseUrl: [::1] accepted and normalized", async () => {
  const result = validateTestDatabaseUrl("mysql://dbuser@[::1]:3306/sjaa_id_system_test");
  assert.equal(result.host, "::1");
  assert.equal(result.dbName, "sjaa_id_system_test");
});

test("validateTestDatabaseUrl: remote IPv4 rejected", async () => {
  assert.throws(
    () => validateTestDatabaseUrl("mysql://dbuser@10.0.0.5:3306/sjaa_id_system_test"),
    /Remote MySQL hosts are not permitted/,
  );
});

test("validateTestDatabaseUrl: remote DNS hostname rejected", async () => {
  assert.throws(
    () => validateTestDatabaseUrl("mysql://dbuser@db.example.com:3306/sjaa_id_system_test"),
    /Remote MySQL hosts are not permitted/,
  );
});

test("validateTestDatabaseUrl: non-mysql protocol rejected", async () => {
  assert.throws(
    () => validateTestDatabaseUrl("http://dbuser@127.0.0.1:3306/sjaa_id_system_test"),
    /must use the mysql: protocol/,
  );
});

test("validateTestDatabaseUrl: missing URL rejected", async () => {
  assert.throws(() => validateTestDatabaseUrl(undefined), /TEST_DATABASE_URL is required/);
  assert.throws(() => validateTestDatabaseUrl(""), /TEST_DATABASE_URL is required/);
});

test("validateTestDatabaseUrl: malformed URL rejected", async () => {
  assert.throws(
    () => validateTestDatabaseUrl("not-a-url"),
    /malformed and could not be parsed/,
  );
});

test("validateTestDatabaseUrl: missing database name rejected", async () => {
  assert.throws(
    () => validateTestDatabaseUrl("mysql://dbuser@127.0.0.1:3306/"),
    /must name a database/,
  );
});

test("validateTestDatabaseUrl: database name not ending in _test rejected", async () => {
  assert.throws(
    () => validateTestDatabaseUrl("mysql://dbuser@127.0.0.1:3306/sjaa_id_system"),
    /Test database name must end with/,
  );
});

test("validateTestDatabaseUrl: database name with unsafe characters rejected", async () => {
  assert.throws(
    () => validateTestDatabaseUrl("mysql://dbuser@127.0.0.1:3306/sjaa-id-system_test"),
    /contains unsafe characters/,
  );
});

test("validateTestDatabaseUrl: missing username rejected", async () => {
  assert.throws(
    () => validateTestDatabaseUrl("mysql://@127.0.0.1:3306/sjaa_id_system_test"),
    /must include an explicit database username/,
  );
});

test("validateTestDatabaseUrl: explicit username with empty password accepted", async () => {
  const result = validateTestDatabaseUrl("mysql://dbuser@127.0.0.1:3306/sjaa_id_system_test");
  assert.equal(result.username, "dbuser");
  assert.equal(result.password, "");
});

test("validateTestDatabaseUrl: malformed percent encoding in db name rejected safely", async () => {
  assert.throws(
    () => validateTestDatabaseUrl("mysql://dbuser@127.0.0.1:3306/%sjaa_id_system_test"),
    /malformed percent encoding/,
  );
});

test("validateTestDatabaseUrl: credentials never printed in diagnostics", async () => {
  const logs = [];
  const originalLog = console.log;
  console.log = (...args) => logs.push(args.join(" "));
  try {
    validateTestDatabaseUrl("mysql://secretuser:secretpass@127.0.0.1:3306/sjaa_id_system_test");
  } finally {
    console.log = originalLog;
  }
  const output = logs.join("\n");
  assert.ok(!output.includes("secretuser"), "username must not appear in diagnostics");
  assert.ok(!output.includes("secretpass"), "password must not appear in diagnostics");
  assert.ok(!output.includes("mysql://"), "connection string must not appear in diagnostics");
});

test("validateTestDatabaseUrl: credentials never printed in error messages", async () => {
  assert.throws(
    () => validateTestDatabaseUrl("mysql://secretuser:secretpass@remote.example.com:3306/sjaa_id_system_test"),
    (err) => {
      assert.ok(!err.message.includes("secretuser"));
      assert.ok(!err.message.includes("secretpass"));
      return true;
    },
  );
});
