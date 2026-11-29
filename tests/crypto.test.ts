import assert from "node:assert/strict";
import test from "node:test";
import { hashPassword, verifyPassword } from "../src/lib/crypto";

// Deterministic fixture produced by the PREVIOUS synchronous implementation
// (scryptSync, N=16384, r=8, p=1, 16-byte salt, 64-byte key) for the fixed
// inputs below. It proves the async implementation still accepts old hashes.
const LEGACY_PASSWORD = "correct horse battery staple";
const LEGACY_HASH =
  "scrypt$16384$8$1$MDEyMzQ1Njc4OWFiY2RlZg==$tjK03tRvEjqCcPwmgtddMkgjlXrk8U/b9rIvfeBMKCcxlckVogBtTKwjk3CpCcSQhX0X2CBkh7x8+hWN0EaASQ==";

test("hashPassword returns a Promise", () => {
  const result = hashPassword("example-password");
  assert.equal(typeof result.then, "function");
  // Consume to avoid an unhandled rejection if the assertion above failed.
  return result.then(() => undefined);
});

test("generated hashes use the six-part scrypt format with current parameters", async () => {
  const hash = await hashPassword("example-password");
  const parts = hash.split("$");
  assert.equal(parts.length, 6);
  assert.equal(parts[0], "scrypt");
  assert.equal(parts[1], "16384");
  assert.equal(parts[2], "8");
  assert.equal(parts[3], "1");

  const salt = Buffer.from(parts[4], "base64");
  const key = Buffer.from(parts[5], "base64");
  assert.equal(salt.length, 16);
  assert.equal(key.length, 64);
});

test("a password verifies against a newly generated hash", async () => {
  const hash = await hashPassword("a-strong-test-password");
  assert.equal(await verifyPassword("a-strong-test-password", hash), true);
});

test("an incorrect password returns false", async () => {
  const hash = await hashPassword("a-strong-test-password");
  assert.equal(await verifyPassword("wrong-password", hash), false);
});

test("legacy synchronous-format hash is accepted by the async implementation", async () => {
  assert.equal(await verifyPassword(LEGACY_PASSWORD, LEGACY_HASH), true);
  assert.equal(await verifyPassword("not-the-password", LEGACY_HASH), false);
});

test("malformed stored hashes return false without throwing", async () => {
  const cases: string[] = [
    "", // empty
    "plaintext", // no scheme
    "bcrypt$16384$8$1$c2FsdA==$a2V5", // unsupported scheme
    "scrypt$16384$8$1$c2FsdA==", // missing key field (5 parts)
    "scrypt$16384$8$1$c2FsdA==$a2V5$extra", // extra field (7 parts)
    "scrypt$0$8$1$c2FsdA==$a2V5", // N not positive
    "scrypt$16384$0$1$c2FsdA==$a2V5", // r not positive
    "scrypt$16384$8$0$c2FsdA==$a2V5", // p not positive
    "scrypt$notanumber$8$1$c2FsdA==$a2V5", // non-numeric N
    "scrypt$16384$8$1$$a2V5", // empty salt
    "scrypt$16384$8$1$c2FsdA==$", // empty key
    "scrypt$3$8$1$c2FsdA==$a2V5", // N not a power of two
    "scrypt$2097152$8$1$c2FsdA==$a2V5", // N above the safe ceiling
    "scrypt$16384$16$1$c2FsdA==$a2V5", // r above the safe ceiling
    "scrypt$16384$8$8$c2FsdA==$a2V5", // p above the safe ceiling
  ];

  for (const stored of cases) {
    assert.equal(
      await verifyPassword("any-password", stored),
      false,
      `expected false for ${JSON.stringify(stored)}`,
    );
  }
});

test("an oversized derived-key field is rejected without throwing", async () => {
  const hugeKey = Buffer.alloc(256, 1).toString("base64");
  const stored = `scrypt$16384$8$1$c2FsdA==$${hugeKey}`;
  assert.equal(await verifyPassword("any-password", stored), false);
});

test("multiple hashes can be generated concurrently with independent results", async () => {
  const passwords = ["alpha", "bravo", "charlie", "delta"];
  const hashes = await Promise.all(passwords.map((p) => hashPassword(p)));
  assert.equal(hashes.length, passwords.length);
  // Each hash verifies only its own password.
  for (let i = 0; i < passwords.length; i++) {
    assert.equal(await verifyPassword(passwords[i], hashes[i]), true);
    const other = (i + 1) % passwords.length;
    assert.equal(await verifyPassword(passwords[other], hashes[i]), false);
  }
});

test("multiple verifications can run concurrently and stay correct", async () => {
  const hash = await hashPassword("shared-target-password");
  const good = await hashPassword("shared-target-password");
  const inputs = [
    ["shared-target-password", hash],
    ["wrong-1", hash],
    ["shared-target-password", good],
    ["wrong-2", good],
  ] as const;
  const results = await Promise.all(
    inputs.map(([password, stored]) => verifyPassword(password, stored)),
  );
  assert.deepEqual(results, [true, false, true, false]);
});