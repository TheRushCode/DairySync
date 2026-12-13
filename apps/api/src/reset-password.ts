import mongoose from "mongoose";
import { connect, check } from "./db";
import { issuePasswordReset } from "./auth";
import { validateEmailEnvironment } from "./email/config";
import { mailer } from "./email/service";
// Run only after independently verifying the account holder's identity.
check(process.argv[2], "Usage: npm run password:reset -- verified-email");
try {
  validateEmailEnvironment();
  await connect();
  const token = await issuePasswordReset(process.argv[2]);
  await mailer.sendPasswordResetEmail(process.argv[2], token);
  console.log("Recovery email accepted by the configured provider.");
} catch {
  console.error(
    "Recovery issuance failed. Check account and email configuration.",
  );
  process.exitCode = 1;
} finally {
  await mongoose.disconnect();
}
