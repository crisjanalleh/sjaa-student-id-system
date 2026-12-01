import path from "node:path";
import { fileURLToPath } from "node:url";
import { runTestDatabaseBootstrap } from "./test-db-bootstrap.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const integrationTest = path.join("tests", "integration", "print-progress.integration.test.ts");

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    runTestDatabaseBootstrap({
      rootDir: root,
      testFile: integrationTest,
    });
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}
