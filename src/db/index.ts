import { drizzle } from "drizzle-orm/mysql2";
import { createPool } from "mysql2/promise";

const databaseUrl = process.env.DATABASE_URL;

if (!databaseUrl) {
  throw new Error("DATABASE_URL is required");
}

const parsedUrl = new URL(databaseUrl);
if (parsedUrl.protocol !== "mysql:") {
  throw new Error("DATABASE_URL must use the mysql:// protocol");
}

/**
 * Parse a positive integer environment variable with a safe default. Throws a
 * clear configuration error for invalid values so a misconfiguration fails fast
 * at startup rather than silently degrading.
 */
function positiveIntEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === "") return fallback;
  const n = Number(raw);
  if (!Number.isSafeInteger(n) || n <= 0) {
    throw new Error(`${name} must be a positive integer (got ${JSON.stringify(raw)}).`);
  }
  return n;
}

// Pool size and queue bound are PER APPLICATION PROCESS. They must be
// coordinated with the database's total connection budget and any other
// services sharing it. A finite queue makes overload fail promptly through the
// existing route error handling instead of accumulating an unbounded driver
// queue; it never silently retries writes (which could duplicate business
// actions).
const connectionLimit = positiveIntEnv("DB_POOL_SIZE", 30);
const queueLimit = positiveIntEnv("DB_QUEUE_LIMIT", 100);
const connectTimeout = positiveIntEnv("DB_CONNECT_TIMEOUT_MS", 10_000);

const globalForDb = globalThis as typeof globalThis & {
  __sjaaMariaDbPool?: ReturnType<typeof createPool>;
};

const pool =
  globalForDb.__sjaaMariaDbPool ??
  createPool({
    host: parsedUrl.hostname,
    port: parsedUrl.port ? Number(parsedUrl.port) : 3306,
    user: decodeURIComponent(parsedUrl.username),
    password: decodeURIComponent(parsedUrl.password),
    database: decodeURIComponent(parsedUrl.pathname.slice(1)),
    // DATETIME columns store the session's local wall-clock (the server's
    // system time_zone, e.g. Asia/Singapore), and MariaDB NOW() defaults write
    // that same wall-clock. "local" makes mysql2 serialize Date parameters and
    // parse DATETIME results in the Node process's local zone, so a Node Date
    // round-trips to the exact same instant (verified delta 0). The previous
    // "Z" interpreted stored wall-clock as UTC and read every timestamp 8h
    // behind, which skewed unread comparisons. See the unread seen_at write in
    // src/lib/unread.ts, which uses the database clock for the same reason.
    timezone: "local",
    waitForConnections: true,
    connectionLimit,
    queueLimit,
    connectTimeout,
  });

if (!globalForDb.__sjaaMariaDbPool) {
  pool.pool.on("connection", (connection) => {
    connection.query("SET time_zone = '+00:00'", (error) => {
      if (!error) return;
      console.error(
        "Could not set the database session timezone to UTC:",
        error.message,
      );
      connection.destroy();
    });
  });
}

// Cached in every environment so separate route bundles never open duplicate pools.
globalForDb.__sjaaMariaDbPool = pool;

export { pool };
export const db = drizzle(pool);
