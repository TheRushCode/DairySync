import assert from "node:assert/strict";
import { mock } from "node:test";
import { mailer } from "../apps/api/src/email/service";
import { recoveryPrivacy } from "../apps/api/src/auth";
import { User, Dairy } from "../apps/api/src/db";
assert.match(
  process.env.MONGO_URL || "",
  /^mongodb:\/\/127\.0\.0\.1:27019\/dairysync_security/,
);
// Each test process gets its own database, so one suite's shared rate counters
// cannot consume another suite's budget. This never clears production counters.
const isolatedURI = new URL(process.env.MONGO_URL!);
isolatedURI.pathname += `_${process.pid}`;
process.env.MONGO_URL = isolatedURI.toString();
process.env.EMAIL_PROVIDER = "brevo-api";
process.env.BREVO_API_KEY = "synthetic-api-key-not-real";
process.env.EMAIL_FROM_ADDRESS = "sender@example.test";
process.env.FRONTEND_URL = "http://localhost:4100";
process.env.APP_ORIGIN = "http://localhost:4100";
process.env.EMAIL_OTP_SECRET = "cd".repeat(32);
export const otpInbox = new Map<string, string>();
export const resetInbox = new Map<string, string>();
export function mockEmail() {
  mock.method(mailer, "sendStatus", async () => {});
  mock.method(
    mailer,
    "sendVerificationOTP",
    async (email: string, otp: string) => {
      otpInbox.set(email, otp);
    },
  );
  mock.method(
    mailer,
    "sendPasswordResetEmail",
    async (email: string, token: string) => {
      resetInbox.set(email, token);
    },
  );
  mock.method(mailer, "sendPasswordChangedEmail", async () => {});
  mock.method(recoveryPrivacy, "wait", async () => {});
}
export async function verifiedFixture(user: string) {
  await User.updateOne(
    { _id: user },
    { $set: { isEmailVerified: true, emailVerifiedAt: new Date() } },
  );
}
export async function startMockAPI() {
  mockEmail();
  const { startServer } = await import("../apps/api/src/server");
  const server = await startServer();
  if (!server.listening)
    await new Promise<void>((resolve) => server.once("listening", resolve));
  return server;
}
export async function registerHTTPFixture(
  origin: string,
  body: { email: string; [key: string]: unknown },
) {
  const post = (path: string, data: unknown) =>
    fetch(origin + path, {
      method: "POST",
      headers: { Origin: origin, "Content-Type": "application/json" },
      body: JSON.stringify(data),
    });
  const response = await post("/api/auth/register", body);
  assert.equal(response.status, 202);
  assert.equal(response.headers.get("set-cookie"), null);
  const pending = await response.json();
  const verified = await post("/api/auth/verify-email", {
    verificationChallenge: pending.verificationChallenge,
    otp: otpInbox.get(body.email.toLowerCase()),
  });
  assert.equal(verified.status, 200);
  const identity = await verified.clone().json();
  assert.equal(identity.status, "pending");
  await Dairy.updateOne(
    { _id: identity.dairy },
    { $set: { status: "approved" } },
  );
  return verified;
}
