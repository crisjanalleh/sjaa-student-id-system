// Shared URL validation for SJAA test-database tooling.
//
// Used by scripts/run-batch-integration.mjs and scripts/create-test-db.mjs so
// their safeguards cannot drift. Dependency-free; uses only Node built-ins.
//
// Safety rules:
//  - Reads/validates ONLY TEST_DATABASE_URL (never falls back to DATABASE_URL).
//  - mysql: protocol only.
//  - Loopback host only (localhost, 127.0.0.1, ::1). IPv6 literals may arrive
//    bracketed ([::1]) from the WHATWG URL parser; brackets are stripped before
//    comparison.
//  - Database name must end in _test and contain only safe identifier chars.
//  - An explicit non-empty database username is required (no silent "root"
//    fallback).
//  - Never logs credentials or complete connection strings.

const ALLOWED_HOSTS = new Set(["localhost", "127.0.0.1", "::1"]);
const TEST_DB_SUFFIX = "_test";
const IDENTIFIER_RE = /^[A-Za-z0-9_]+$/;

export function normalizeHost(hostname) {
  const h = String(hostname).toLowerCase();
  if (h.startsWith("[") && h.endsWith("]")) {
    return h.slice(1, -1);
  }
  return h;
}

export function validateTestDatabaseUrl(raw) {
  if (!raw || typeof raw !== "string") {
    throw new Error(
      "TEST_DATABASE_URL is required. Set it to a local MySQL test database (name must end in '_test').",
    );
  }

  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error("TEST_DATABASE_URL is malformed and could not be parsed as a URL.");
  }

  if (parsed.protocol !== "mysql:") {
    throw new Error(`TEST_DATABASE_URL must use the mysql: protocol (got ${parsed.protocol}).`);
  }

  const host = normalizeHost(parsed.hostname);
  if (!ALLOWED_HOSTS.has(host)) {
    throw new Error(`Remote MySQL hosts are not permitted for test setup (host: ${host}).`);
  }

  const pathname = parsed.pathname || "";
  let dbName;
  try {
    dbName = decodeURIComponent(pathname.slice(1));
  } catch {
    throw new Error("TEST_DATABASE_URL contains malformed percent encoding in the database name.");
  }
  if (!dbName) {
    throw new Error("TEST_DATABASE_URL must name a database.");
  }
  if (!dbName.endsWith(TEST_DB_SUFFIX)) {
    throw new Error(`Test database name must end with '${TEST_DB_SUFFIX}' (got ${dbName}).`);
  }
  if (!IDENTIFIER_RE.test(dbName)) {
    throw new Error(`Test database name contains unsafe characters: ${dbName}`);
  }

  if (!parsed.username) {
    throw new Error("TEST_DATABASE_URL must include an explicit database username.");
  }

  // Safe diagnostic output only: host and database name, no credentials.
  console.log(`Validated test database target: ${dbName} on ${host}`);

  return {
    parsed,
    dbName,
    host,
    url: raw,
    username: decodeURIComponent(parsed.username),
    password: parsed.password ? decodeURIComponent(parsed.password) : "",
  };
}
