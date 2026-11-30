import assert from "node:assert/strict";
import test from "node:test";
import { trustedProxyHeaderEnv } from "../src/lib/config";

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
