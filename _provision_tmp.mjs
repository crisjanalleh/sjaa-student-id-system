import { db } from "./src/db";
import { adminUsers } from "./src/db/schema";
import { hashPassword } from "./src/lib/crypto";
import { randomBytes } from "node:crypto";
import { writeFileSync } from "node:fs";

const username = "e2e_test_admin_" + Date.now();
const password = randomBytes(24).toString("base64url");
const hash = await hashPassword(password);

await db.insert(adminUsers).values({
  username,
  passwordHash: hash,
  fullName: "E2E Test Administrator",
  email: username + "@example.invalid",
  isActive: true,
});

writeFileSync("C:/Users/Crisjan/AppData/Local/Temp/kilo/e2e-creds.json", JSON.stringify({ username, password }), "utf8");
console.log("PROVISIONED", username);
