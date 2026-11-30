import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { trustedProxyHeaderEnv } from "../src/lib/config";
import { parseIntEnv } from "../src/lib/intake-gate";

const CONCURRENCY = { name: "INTAKE_CONCURRENCY", fallback: 4, min: 1, max: 64 };
const QUEUE = { name: "INTAKE_QUEUE", fallback: 250, min: 1, max: 10_000 };
const WAIT = { name: "INTAKE_WAIT_MS", fallback: 25_000, min: 1, max: 120_000 };

function env(name: string): string | undefined {
  return process.env[name];
}
function setEnv(name: string, value: string | undefined): void {
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
}

test("config: trustedProxyHeaderEnv defaults to x-forwarded-for when absent", () => {
  const before = { h: env("TRUSTED_PROXY_HEADER"), tp: env("TRUSTED_PROXY") };
  try {
    setEnv("TRUSTED_PROXY_HEADER", undefined);
    setEnv("TRUSTED_PROXY", undefined);
    assert.equal(trustedProxyHeaderEnv(), "x-forwarded-for");
  } finally {
    setEnv("TRUSTED_PROXY_HEADER", before.h);
    setEnv("TRUSTED_PROXY", before.tp);
  }
});

test("config: trustedProxyHeaderEnv defaults to x-forwarded-for when empty", () => {
  const before = { h: env("TRUSTED_PROXY_HEADER"), tp: env("TRUSTED_PROXY") };
  try {
    setEnv("TRUSTED_PROXY_HEADER", "");
    setEnv("TRUSTED_PROXY", undefined);
    assert.equal(trustedProxyHeaderEnv(), "x-forwarded-for");
  } finally {
    setEnv("TRUSTED_PROXY_HEADER", before.h);
    setEnv("TRUSTED_PROXY", before.tp);
  }
});

test("config: trustedProxyHeaderEnv accepts supported values", () => {
  const before = { h: env("TRUSTED_PROXY_HEADER"), tp: env("TRUSTED_PROXY") };
  try {
    setEnv("TRUSTED_PROXY", "true");
    for (const header of ["cf-connecting-ip", "x-real-ip", "x-forwarded-for"]) {
      setEnv("TRUSTED_PROXY_HEADER", header);
      assert.equal(trustedProxyHeaderEnv(), header);
    }
    // Case is normalized.
    setEnv("TRUSTED_PROXY_HEADER", "CF-CONNECTING-IP");
    assert.equal(trustedProxyHeaderEnv(), "cf-connecting-ip");
    setEnv("TRUSTED_PROXY_HEADER", "  X-Real-IP  ");
    assert.equal(trustedProxyHeaderEnv(), "x-real-ip");
  } finally {
    setEnv("TRUSTED_PROXY_HEADER", before.h);
    setEnv("TRUSTED_PROXY", before.tp);
  }
});

test("config: trustedProxyHeaderEnv fails fast on an unsupported explicit value in production proxy mode", () => {
  const before = { h: env("TRUSTED_PROXY_HEADER"), tp: env("TRUSTED_PROXY") };
  try {
    setEnv("TRUSTED_PROXY", "true");
    setEnv("TRUSTED_PROXY_HEADER", "x-custom-ip");
    assert.throws(() => trustedProxyHeaderEnv(), /Unsupported TRUSTED_PROXY_HEADER/);
  } finally {
    setEnv("TRUSTED_PROXY_HEADER", before.h);
    setEnv("TRUSTED_PROXY", before.tp);
  }
});

test("config: trustedProxyHeaderEnv does not fail fast when TRUSTED_PROXY is false", () => {
  const before = { h: env("TRUSTED_PROXY_HEADER"), tp: env("TRUSTED_PROXY") };
  try {
    setEnv("TRUSTED_PROXY", "false");
    setEnv("TRUSTED_PROXY_HEADER", "x-custom-ip");
    assert.equal(trustedProxyHeaderEnv(), "x-forwarded-for");
  } finally {
    setEnv("TRUSTED_PROXY_HEADER", before.h);
    setEnv("TRUSTED_PROXY", before.tp);
  }
});

type IntSetting = { name: string; fallback: number; min: number; max: number };

function assertParse(setting: IntSetting, raw: string | undefined, expected: number) {
  assert.equal(parseIntEnv(raw, setting), expected);
}

function assertRejects(setting: IntSetting, raw: string | undefined) {
  assert.throws(
    () => parseIntEnv(raw, setting),
    new RegExp(`Invalid ${setting.name}: must be a positive`),
  );
}

test("config: intake unset value uses the documented default", () => {
  assertParse(CONCURRENCY, undefined, 4);
  assertParse(QUEUE, undefined, 250);
  assertParse(WAIT, undefined, 25_000);
});

test("config: intake whitespace-only value uses the documented default", () => {
  assertParse(CONCURRENCY, "   ", 4);
  assertParse(QUEUE, "\t\n", 250);
  assertParse(WAIT, "  ", 25_000);
});

test("config: intake valid ordinary values are accepted", () => {
  assertParse(CONCURRENCY, "8", 8);
  assertParse(QUEUE, "500", 500);
  assertParse(WAIT, "30000", 30_000);
});

test("config: intake lower and upper boundaries are accepted", () => {
  assertParse(CONCURRENCY, "1", 1);
  assertParse(CONCURRENCY, "64", 64);
  assertParse(QUEUE, "1", 1);
  assertParse(QUEUE, "10000", 10_000);
  assertParse(WAIT, "1", 1);
  assertParse(WAIT, "120000", 120_000);
});

test("config: intake value above the maximum is rejected", () => {
  assertRejects(CONCURRENCY, "65");
  assertRejects(QUEUE, "10001");
  assertRejects(WAIT, "120001");
});

test("config: intake zero and negative values are rejected", () => {
  assertRejects(CONCURRENCY, "0");
  assertRejects(QUEUE, "0");
  assertRejects(WAIT, "0");
  assertRejects(CONCURRENCY, "-1");
  assertRejects(QUEUE, "-4");
  assertRejects(WAIT, "-100");
});

test("config: intake malformed values are rejected", () => {
  const malformed = ["4workers", "2.9", "1e2", "+4", "-1", "10ms", "0x10", "1,000", "1 0"];
  for (const raw of malformed) {
    assertRejects(CONCURRENCY, raw);
    assertRejects(QUEUE, raw);
    assertRejects(WAIT, raw);
  }
});

test("config: intake unsafe integers are rejected", () => {
  assertRejects(CONCURRENCY, "9007199254740993");
  assertRejects(QUEUE, "999999999999999999999");
  assertRejects(WAIT, "18446744073709551616");
});

test("config: intake wait 40 ms override remains valid", () => {
  assert.equal(parseIntEnv("40", WAIT), 40);
});

test("config: invalid INTAKE_WAIT_MS fails during module initialization", () => {
  const result = spawnSync(
    process.execPath,
    ["--import", "tsx", "--input-type=module", "-e", "await import('./src/lib/intake-gate.ts')"],
    {
      cwd: process.cwd(),
      env: {
        ...process.env,
        INTAKE_CONCURRENCY: "4",
        INTAKE_QUEUE: "250",
        INTAKE_WAIT_MS: "40ms",
      },
      encoding: "utf8",
    },
  );
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Invalid INTAKE_WAIT_MS/);
});

test("config: intake surrounding whitespace is trimmed before validation", () => {
  assert.equal(parseIntEnv("  8  ", CONCURRENCY), 8);
  assert.equal(parseIntEnv("\t500\n", QUEUE), 500);
  assert.equal(parseIntEnv(" 30000 ", WAIT), 30_000);
});

