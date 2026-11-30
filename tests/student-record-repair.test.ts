import assert from "node:assert/strict";
import test from "node:test";
import {
  parseRepairArgs,
  runStudentRecordRepair,
  withRepairTransaction,
  type RepairDatabase,
} from "../src/lib/student-record-repair";

test("repair arguments default to dry-run and accept only explicit --apply", () => {
  assert.deepEqual(parseRepairArgs([]), { apply: false });
  assert.deepEqual(parseRepairArgs(["--apply"]), { apply: true });
  assert.throws(() => parseRepairArgs(["--dry-run"]), /Unknown repair option/);
  assert.throws(() => parseRepairArgs(["--apply", "--apply"]), /only once/);
  assert.throws(() => parseRepairArgs(["--apply", "--force"]), /Unknown repair option/);
});

function makeDb() {
  const calls: string[] = [];
  const db: RepairDatabase = {
    async count(sql) {
      calls.push(sql);
      return calls.length;
    },
    async transaction(work) {
      calls.push("transaction");
      return work({
        async clearUnsupportedStrands() {
          calls.push("update");
          return 1;
        },
      });
    },
  };
  return { db, calls };
}

test("default repair is aggregate dry-run and performs no mutation", async () => {
  const { db, calls } = makeDb();
  const output: string[] = [];
  const counts = await runStudentRecordRepair(parseRepairArgs([]), db, (line) => output.push(line));
  assert.deepEqual(counts, { unsupportedStrands: 1, missingEmails: 2, missingGrades: 3 });
  assert.equal(calls.includes("transaction"), false);
  assert.match(output.join("\n"), /Unsupported non-empty track_strand values to clear: 1/);
  assert.match(output.join("\n"), /Records with missing email: 2/);
  assert.match(output.join("\n"), /Records with missing grade: 3/);
  assert.doesNotMatch(output.join("\n"), /student|application_code|LRN|@/i);
});

test("explicit apply runs only unsupported-strand update in transaction", async () => {
  const { db, calls } = makeDb();
  const counts = await runStudentRecordRepair(parseRepairArgs(["--apply"]), db, () => undefined);
  assert.deepEqual(counts, { unsupportedStrands: 1, missingEmails: 2, missingGrades: 3 });
  assert.deepEqual(calls.slice(-2), ["transaction", "update"]);
});

test("repair transaction rolls back and releases when update fails", async () => {
  const calls: string[] = [];
  const failure = new Error("isolated stub failure");
  await assert.rejects(
    () => withRepairTransaction({
      async beginTransaction() { calls.push("begin"); },
      async commit() { calls.push("commit"); },
      async rollback() { calls.push("rollback"); },
      release() { calls.push("release"); },
    }, async () => { throw failure; }),
    failure,
  );
  assert.deepEqual(calls, ["begin", "rollback", "release"]);
});
