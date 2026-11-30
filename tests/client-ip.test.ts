import assert from "node:assert/strict";
import test from "node:test";
import { clientIp, hasClientIdentity, normalizeClientIp, UNKNOWN_CLIENT_IP } from "../src/lib/request";
import { config } from "../src/lib/config";

function reqWithHeaders(headers: Record<string, string>): Request {
  return new Request("http://localhost/api/test", { headers });
}

test("normalizeClientIp: valid IPv4 accepted", () => {
  assert.equal(normalizeClientIp("203.0.113.7"), "203.0.113.7");
});

test("normalizeClientIp: valid IPv6 accepted", () => {
  assert.equal(normalizeClientIp("2001:db8::1"), "2001:db8::1");
});

test("normalizeClientIp: trims surrounding whitespace", () => {
  assert.equal(normalizeClientIp("  198.51.100.9  "), "198.51.100.9");
});

test("normalizeClientIp: empty / missing rejected", () => {
  assert.equal(normalizeClientIp(null), null);
  assert.equal(normalizeClientIp(undefined), null);
  assert.equal(normalizeClientIp(""), null);
  assert.equal(normalizeClientIp("   "), null);
});

test("normalizeClientIp: malformed values rejected", () => {
  assert.equal(normalizeClientIp("not-an-ip"), null);
  assert.equal(normalizeClientIp("999.999.999.999"), null);
  assert.equal(normalizeClientIp("1.2.3"), null);
  assert.equal(normalizeClientIp("hello, world"), null);
});

test("normalizeClientIp: overlong values rejected", () => {
  assert.equal(normalizeClientIp("1".repeat(65)), null);
});

test("normalizeClientIp: IPv4-mapped IPv6 rejected as ambiguous", () => {
  assert.equal(normalizeClientIp("::ffff:1.2.3.4"), null);
  assert.equal(normalizeClientIp("::FFFF:192.0.2.1"), null);
});

test("clientIp: returns UNKNOWN when trusted proxy disabled (local dev)", () => {
  const original = { tp: config.trustedProxy, th: config.trustedProxyHeader };
  try {
    (config as { trustedProxy: boolean }).trustedProxy = false;
    const ip = clientIp(reqWithHeaders({ "cf-connecting-ip": "203.0.113.7", "x-forwarded-for": "203.0.113.7" }));
    assert.equal(ip, UNKNOWN_CLIENT_IP);
    assert.equal(hasClientIdentity(ip), false);
  } finally {
    (config as { trustedProxy: boolean }).trustedProxy = original.tp;
    (config as { trustedProxyHeader: string }).trustedProxyHeader = original.th;
  }
});

test("clientIp: cf-connecting-ip used when configured", () => {
  const original = { tp: config.trustedProxy, th: config.trustedProxyHeader };
  try {
    (config as { trustedProxy: boolean }).trustedProxy = true;
    (config as { trustedProxyHeader: string }).trustedProxyHeader = "cf-connecting-ip";
    const ip = clientIp(reqWithHeaders({ "cf-connecting-ip": "203.0.113.7" }));
    assert.equal(ip, "203.0.113.7");
    assert.equal(hasClientIdentity(ip), true);
  } finally {
    (config as { trustedProxy: boolean }).trustedProxy = original.tp;
    (config as { trustedProxyHeader: string }).trustedProxyHeader = original.th;
  }
});

test("clientIp: x-real-ip used when configured", () => {
  const original = { tp: config.trustedProxy, th: config.trustedProxyHeader };
  try {
    (config as { trustedProxy: boolean }).trustedProxy = true;
    (config as { trustedProxyHeader: string }).trustedProxyHeader = "x-real-ip";
    const ip = clientIp(reqWithHeaders({ "x-real-ip": "198.51.100.9" }));
    assert.equal(ip, "198.51.100.9");
  } finally {
    (config as { trustedProxy: boolean }).trustedProxy = original.tp;
    (config as { trustedProxyHeader: string }).trustedProxyHeader = original.th;
  }
});

test("clientIp: x-forwarded-for uses only the LAST hop (trusted proxy appends real peer)", () => {
  const original = { tp: config.trustedProxy, th: config.trustedProxyHeader };
  try {
    (config as { trustedProxy: boolean }).trustedProxy = true;
    (config as { trustedProxyHeader: string }).trustedProxyHeader = "x-forwarded-for";
    // Client-controlled earlier entries must be ignored; the last hop is the
    // real peer appended by the single trusted proxy.
    const ip = clientIp(reqWithHeaders({ "x-forwarded-for": "1.1.1.1, 2.2.2.2, 203.0.113.7" }));
    assert.equal(ip, "203.0.113.7");
  } finally {
    (config as { trustedProxy: boolean }).trustedProxy = original.tp;
    (config as { trustedProxyHeader: string }).trustedProxyHeader = original.th;
  }
});

test("clientIp: spoofed/garbage header yields UNKNOWN, not attacker identity", () => {
  const original = { tp: config.trustedProxy, th: config.trustedProxyHeader };
  try {
    (config as { trustedProxy: boolean }).trustedProxy = true;
    (config as { trustedProxyHeader: string }).trustedProxyHeader = "cf-connecting-ip";
    const ip = clientIp(reqWithHeaders({ "cf-connecting-ip": "<script>alert(1)</script>" }));
    assert.equal(ip, UNKNOWN_CLIENT_IP);
    assert.equal(hasClientIdentity(ip), false);
  } finally {
    (config as { trustedProxy: boolean }).trustedProxy = original.tp;
    (config as { trustedProxyHeader: string }).trustedProxyHeader = original.th;
  }
});

test("clientIp: missing configured header yields UNKNOWN", () => {
  const original = { tp: config.trustedProxy, th: config.trustedProxyHeader };
  try {
    (config as { trustedProxy: boolean }).trustedProxy = true;
    (config as { trustedProxyHeader: string }).trustedProxyHeader = "cf-connecting-ip";
    const ip = clientIp(reqWithHeaders({ "x-forwarded-for": "203.0.113.7" }));
    assert.equal(ip, UNKNOWN_CLIENT_IP);
  } finally {
    (config as { trustedProxy: boolean }).trustedProxy = original.tp;
    (config as { trustedProxyHeader: string }).trustedProxyHeader = original.th;
  }
});