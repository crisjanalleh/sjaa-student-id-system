import { createPool } from "mysql2/promise";

async function main() {
  const testUrl = process.env.TEST_DATABASE_URL;
  if (!testUrl) {
    console.error("TEST_DATABASE_URL is required");
    process.exit(1);
  }

  const parsed = new URL(testUrl);
  const dbName = parsed.pathname.slice(1);
  if (!dbName.includes("_test") && !dbName.includes("test")) {
    console.error(`Refusing to use non-test database: ${dbName}`);
    process.exit(1);
  }

  // Connect to the mysql system database to create the test database
  const adminPool = createPool({
    host: parsed.hostname,
    port: parsed.port ? Number(parsed.port) : 3306,
    user: parsed.username ? decodeURIComponent(parsed.username) : "root",
    password: parsed.password ? decodeURIComponent(parsed.password) : "",
    database: "mysql",
  });

  const conn = await adminPool.getConnection();
  try {
    await conn.query(`CREATE DATABASE IF NOT EXISTS \`${dbName}\``);
    console.log(`Created test database: ${dbName}`);
  } finally {
    conn.release();
    await adminPool.end();
  }
}

main().catch((err) => {
  console.error("Failed to create test database:", err instanceof Error ? err.message : err);
  process.exit(1);
});
