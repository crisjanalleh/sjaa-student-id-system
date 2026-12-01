import path from "node:path";
import { fileURLToPath } from "node:url";
import { runTestDatabaseBootstrap } from "./test-db-bootstrap.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export function runDbTest(testFile, options = {}) {
  return runTestDatabaseBootstrap({
    ...options,
    root,
    testFile,
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    runDbTest(process.argv[2]);
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}
