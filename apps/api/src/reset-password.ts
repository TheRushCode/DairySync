import { mkdir, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import mongoose from "mongoose";
import { connect, check } from "./db";
import { issuePasswordReset } from "./auth";

// Run only after independently verifying the account holder's identity.
check(process.argv[2], "Usage: npm run password:reset -- verified-email");
try {
  await connect();
  const token = await issuePasswordReset(process.argv[2]);
  await mkdir(".local", { recursive: true, mode: 0o700 });
  const file = `.local/password-reset-${randomUUID()}.json`;
  await writeFile(file, JSON.stringify({ token, expiresInMinutes: 15 }), {
    mode: 0o600,
    flag: "wx",
  });
  console.log(
    `Recovery token saved to ${file}. Deliver privately to the verified account holder, then delete the file.`,
  );
} catch {
  console.error(
    "Recovery issuance failed. Check account and deployment configuration.",
  );
  process.exitCode = 1;
} finally {
  await mongoose.disconnect();
}
