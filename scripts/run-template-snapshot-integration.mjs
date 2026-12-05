import path from "node:path";
import { fileURLToPath } from "node:url";
import { runTestDatabaseBootstrap } from "./test-db-bootstrap.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const integrationTest = path.join("tests", "integration", "template-snapshot.integration.test.ts");

export function runTemplateSnapshotIntegration(options = {}) {
  return runTestDatabaseBootstrap({
    ...options,
    root,
    testFile: integrationTest,
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    runTemplateSnapshotIntegration();
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}