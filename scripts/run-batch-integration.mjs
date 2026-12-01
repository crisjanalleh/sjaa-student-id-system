import path from "node:path";
import { fileURLToPath } from "node:url";
import { runTestDatabaseBootstrap } from "./test-db-bootstrap.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const integrationTest = path.join("tests", "integration", "batch-creation.integration.test.ts");

export function runBatchIntegration(options = {}) {
  return runTestDatabaseBootstrap({
    ...options,
    root,
    testFile: integrationTest,
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    runBatchIntegration();
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}
