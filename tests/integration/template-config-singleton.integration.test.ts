import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { eq } from "drizzle-orm";
import { db, pool } from "@/db";
import { idTemplateConfig } from "@/db/schema";
import { getTemplateConfig, getTemplateConfigForUpdate } from "@/lib/template";

const testUrl = process.env.TEST_DATABASE_URL;
if (!testUrl) {
  throw new Error("TEST_DATABASE_URL is required and must point to a local database ending in '_test'.");
}
if (process.env.DATABASE_URL !== testUrl) {
  throw new Error("DATABASE_URL must equal TEST_DATABASE_URL before database modules are imported.");
}
const parsedTestUrl = new URL(testUrl);
const normalizedHost = parsedTestUrl.hostname.replace(/^\[|\]$/g, "").toLowerCase();
if (
  parsedTestUrl.protocol !== "mysql:" ||
  !["localhost", "127.0.0.1", "::1"].includes(normalizedHost) ||
  !decodeURIComponent(parsedTestUrl.pathname.slice(1)).endsWith("_test")
) {
  throw new Error("Refusing to run template singleton tests against a non-local test database.");
}

before(async () => {
  await db.delete(idTemplateConfig);
});

after(async () => {
  await db.delete(idTemplateConfig);
  await pool.end();
});

test("concurrent template reads initialize exactly one canonical row", async () => {
  const configs = await Promise.all(
    Array.from({ length: 32 }, () => getTemplateConfig()),
  );
  assert.equal(new Set(configs.map((config) => config.id)).size, 1);
  assert.equal(configs.length, 32);
  const rows = await db.select().from(idTemplateConfig);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].id, configs[0].id);
});

test("concurrent locked reads preserve settings and normal version increments", async () => {
  const [canonical] = await db.select().from(idTemplateConfig).limit(1);
  await db
    .update(idTemplateConfig)
    .set({
      version: 7,
      schoolYear: "2031-2032",
      signatoryTitle: "Keep this title",
      updatedAt: new Date(),
    })
    .where(eq(idTemplateConfig.id, canonical.id));

  const locked = await Promise.all(
    Array.from({ length: 16 }, () =>
      db.transaction(async (tx) => {
        const row = await getTemplateConfigForUpdate(tx);
        await new Promise((resolve) => setTimeout(resolve, 5));
        return row;
      }),
    ),
  );
  assert.equal(new Set(locked.map((row) => row.id)).size, 1);
  assert.ok(locked.every(
    (row) => row.version === 7 &&
      row.schoolYear === "2031-2032" &&
      row.signatoryTitle === "Keep this title",
  ));
  const [afterInitialization] = await db.select().from(idTemplateConfig);
  assert.deepEqual(
    [afterInitialization.version, afterInitialization.schoolYear, afterInitialization.signatoryTitle],
    [7, "2031-2032", "Keep this title"],
  );

  const versions: number[] = [];
  for (let index = 0; index < 3; index += 1) {
    versions.push(await db.transaction(async (tx) => {
      const current = await getTemplateConfigForUpdate(tx);
      const nextVersion = current.version + 1;
      await tx
        .update(idTemplateConfig)
        .set({ version: nextVersion, updatedAt: new Date() })
        .where(eq(idTemplateConfig.id, current.id));
      return nextVersion;
    }));
  }
  assert.deepEqual(versions, [8, 9, 10]);
});

test("the database rejects duplicate rows and writes to the generated guard", async () => {
  const [canonical] = await db.select().from(idTemplateConfig).limit(1);
  await assert.rejects(
    () => db.insert(idTemplateConfig).values({ schoolYear: "2032-2033" }),
  );
  await assert.rejects(
    () => pool.query(
      `INSERT INTO id_template_config (school_year, singleton_guard)
       VALUES ('2032-2033', 2)`,
    ),
  );
  await pool.query(
    "UPDATE id_template_config SET singleton_guard = 2 WHERE id = ?",
    [canonical.id],
  );
  const rows = await db.select().from(idTemplateConfig);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].id, canonical.id);
  assert.equal(rows[0].singletonGuard, 1);
});
