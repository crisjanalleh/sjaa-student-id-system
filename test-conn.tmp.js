const { createPool } = require("mysql2/promise");
(async () => {
  const p = createPool({ host: "127.0.0.1", port: 3306, user: "root", password: "", database: "sjaa_id_system_test" });
  const c = await p.getConnection();
  const [r] = await c.query("SELECT 1 AS ok");
  console.log("Connected OK:", JSON.stringify(r));
  c.release();
  await p.end();
  process.exit(0);
})().catch((err) => {
  console.error("Failed:", err.message);
  process.exit(1);
});
