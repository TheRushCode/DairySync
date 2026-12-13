import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import mongoose from "mongoose";
import nodemailer from "nodemailer";
import {
  mockEmail,
  otpInbox,
  resetInbox,
  verifiedFixture,
} from "./auth-support";
import {
  connect,
  User,
  Session,
  PasswordReset,
  Dairy,
  hash,
} from "../apps/api/src/db";
import {
  register,
  registrationFlow,
  loginFlow,
  authenticate,
  grant,
  identity,
  forgotPassword,
  resetPassword,
  checkedContext,
  recoveryPrivacy,
} from "../apps/api/src/auth";
import {
  verifyEmail,
  resendOTP,
  generateOTP,
  otpHash,
  EmailVerification,
  VerificationTicket,
} from "../apps/api/src/email-verification";
import { mailer, sendEmail } from "../apps/api/src/email/service";
import { emailConfig, challengeConfig } from "../apps/api/src/email/config";
import {
  verificationTemplate,
  resetTemplate,
} from "../apps/api/src/email/templates";
import { migrateEmailVerification } from "../apps/api/src/migrate-email";
mockEmail();
await connect();
after(() => mongoose.disconnect());
const credentials = () => ({
  email: `email-${randomUUID()}@example.test`,
  password: "Email-test-password-2026!",
  device: randomUUID(),
  name: "Email test dairy",
  village: "Synthetic",
});
const contextFor = async (a: ReturnType<typeof credentials>) =>
  authenticate({ email: a.email, password: a.password, device: a.device });
async function pending() {
  const a = credentials();
  const response = await registrationFlow(a);
  return { a, response, c: await contextFor(a) };
}
async function allowResend(user: string) {
  await EmailVerification.updateOne(
    { _id: user },
    { lastSent: new Date(Date.now() - 61000) },
  );
}
async function verifyPending(p: Awaited<ReturnType<typeof pending>>) {
  return verifyEmail({
    verificationChallenge: p.response.verificationChallenge,
    otp: otpInbox.get(p.a.email),
  });
}

test("OTP cryptography includes leading zeroes, purpose, user, email and challenge", () => {
  for (let i = 0; i < 100; i++) assert.match(generateOTP(), /^\d{6}$/);
  const value = otpHash("a", "a@example.test", "challenge", "000001");
  assert.equal(value.length, 64);
  assert.notEqual(value, hash("000001"));
  assert.notEqual(value, otpHash("b", "a@example.test", "challenge", "000001"));
  assert.notEqual(value, otpHash("a", "b@example.test", "challenge", "000001"));
  assert.notEqual(value, otpHash("a", "a@example.test", "another", "000001"));
});
test("registration returns restricted challenge without normal session or sensitive fields", async () => {
  const p = await pending();
  assert.equal(p.response.code, "EMAIL_VERIFICATION_REQUIRED");
  assert.equal(p.response.maskedEmail.endsWith("@example.test"), true);
  assert.equal(await Session.countDocuments({ user: p.c.user }), 0);
  assert.equal((await User.findById(p.c.user))!.isEmailVerified, false);
  const stored = await EmailVerification.findById(p.c.user).select("+otpHash");
  assert.equal(
    stored!.otpHash,
    otpHash(
      p.c.user,
      p.a.email,
      stored!.challengeId!,
      otpInbox.get(p.a.email)!,
    ),
  );
  assert.ok(!JSON.stringify(p.response).includes(otpInbox.get(p.a.email)!));
  assert.ok(
    !JSON.stringify(await EmailVerification.findById(p.c.user)).includes(
      stored!.otpHash!,
    ),
  );
  assert.equal(
    await VerificationTicket.findById(p.response.verificationChallenge),
    null,
  );
  await assert.rejects(grant({ headers: {} } as any, {} as any, p.c));
});
test("duplicate and concurrent registration preserve one user and dairy", async () => {
  const a = credentials();
  const results = await Promise.all([registrationFlow(a), registrationFlow(a)]);
  assert.equal(await User.countDocuments({ email: a.email }), 1);
  const c = await contextFor(a);
  assert.equal(await Dairy.countDocuments({ _id: c.dairy }), 1);
  assert.ok(results.every((r) => r.code === "EMAIL_VERIFICATION_REQUIRED"));
  await assert.rejects(
    registrationFlow({ ...a, password: "Wrong-password-2026!" }),
    { status: 409 },
  );
});
test("correct OTP verifies once and concurrent replay fails", async () => {
  const p = await pending(),
    body = {
      verificationChallenge: p.response.verificationChallenge,
      otp: otpInbox.get(p.a.email),
    };
  const result = await Promise.allSettled([
    verifyEmail(body),
    verifyEmail(body),
  ]);
  assert.equal(result.filter((r) => r.status === "fulfilled").length, 1);
  const user = await User.findById(p.c.user);
  assert.equal(user!.isEmailVerified, true);
  assert.ok(user!.emailVerifiedAt);
  assert.equal(await VerificationTicket.countDocuments({ user: p.c.user }), 0);
  assert.equal(
    (await EmailVerification.findById(p.c.user).select("+otpHash"))!.otpHash,
    undefined,
  );
  await assert.rejects(verifyEmail(body));
});
test("wrong OTP persists attempts and fifth failure exhausts challenge", async () => {
  const p = await pending(),
    wrong = otpInbox.get(p.a.email) === "000000" ? "000001" : "000000";
  for (let i = 0; i < 5; i++)
    await assert.rejects(
      verifyEmail({
        verificationChallenge: p.response.verificationChallenge,
        otp: wrong,
      }),
      { code: i === 4 ? "OTP_ATTEMPTS_EXCEEDED" : "INVALID_OTP" },
    );
  assert.equal((await EmailVerification.findById(p.c.user))!.attempts, 5);
  await assert.rejects(verifyPending(p), { code: "OTP_ATTEMPTS_EXCEEDED" });
  assert.equal((await User.findById(p.c.user))!.isEmailVerified, false);
});
test("OTP expiry and restricted-ticket expiry are enforced independently of TTL", async () => {
  const p = await pending();
  await EmailVerification.updateOne(
    { _id: p.c.user },
    { expires: new Date(0) },
  );
  await assert.rejects(verifyPending(p), { code: "OTP_EXPIRED" });
  await VerificationTicket.updateOne(
    { _id: hash(p.response.verificationChallenge) },
    { expires: new Date(0) },
  );
  await assert.rejects(
    resendOTP({ verificationChallenge: p.response.verificationChallenge }),
    { code: "INVALID_VERIFICATION_CHALLENGE" },
  );
});
test("resend cooldown survives repeated login, concurrent requests and delivery failure", async (t) => {
  const p = await pending(),
    oldCode = otpInbox.get(p.a.email)!;
  await assert.rejects(
    resendOTP({ verificationChallenge: p.response.verificationChallenge }),
    { code: "OTP_RESEND_COOLDOWN" },
  );
  const login = await loginFlow({
    email: p.a.email,
    password: p.a.password,
    device: p.a.device,
  });
  assert.ok("code" in login);
  assert.equal(otpInbox.get(p.a.email), oldCode);
  await allowResend(p.c.user);
  const result = await Promise.allSettled([
    resendOTP({ verificationChallenge: (login as any).verificationChallenge }),
    resendOTP({ verificationChallenge: (login as any).verificationChallenge }),
  ]);
  assert.equal(result.filter((r) => r.status === "fulfilled").length, 1);
  const state = await EmailVerification.findById(p.c.user);
  assert.equal(state!.sends, 2);
  await allowResend(p.c.user);
  const stub = t.mock.method(mailer, "sendVerificationOTP", async () => {
    throw new Error("private provider error");
  });
  const failed = await resendOTP({
    verificationChallenge: (login as any).verificationChallenge,
  });
  assert.equal(failed.deliveryCode, "EMAIL_DELIVERY_FAILED");
  assert.ok(!JSON.stringify(failed).includes("private provider"));
  stub.mock.restore();
});
test("replacement invalidates old OTP, hourly sends and global failures are not reset", async () => {
  const p = await pending(),
    oldCode = otpInbox.get(p.a.email)!;
  await allowResend(p.c.user);
  await resendOTP({ verificationChallenge: p.response.verificationChallenge });
  const fresh = otpInbox.get(p.a.email)!;
  if (fresh !== oldCode)
    await assert.rejects(
      verifyEmail({
        verificationChallenge: p.response.verificationChallenge,
        otp: oldCode,
      }),
      { code: "INVALID_OTP" },
    );
  const before = (await EmailVerification.findById(p.c.user))!.failures;
  for (let i = 0; i < 3; i++) {
    await allowResend(p.c.user);
    await resendOTP({
      verificationChallenge: p.response.verificationChallenge,
    });
  }
  await allowResend(p.c.user);
  await assert.rejects(
    resendOTP({ verificationChallenge: p.response.verificationChallenge }),
    { code: "RATE_LIMIT_EXCEEDED" },
  );
  assert.equal((await EmailVerification.findById(p.c.user))!.failures, before);
  const again = await loginFlow({
    email: p.a.email,
    password: p.a.password,
    device: p.a.device,
  });
  assert.equal((again as any).delivery, "cooldown");
  assert.equal((await EmailVerification.findById(p.c.user))!.sends, 5);
});
test("unverified login verifies password first, old sessions fail, verified login sends no email", async (t) => {
  const p = await pending();
  const sends = t.mock.method(mailer, "sendVerificationOTP", async () => {});
  await assert.rejects(
    loginFlow({
      email: p.a.email,
      password: "Wrong-password-2026!",
      device: p.a.device,
    }),
    { status: 401 },
  );
  assert.equal(sends.mock.callCount(), 0);
  const token = "ef".repeat(32);
  await Session.create({
    _id: hash(token),
    user: p.c.user,
    dairy: p.c.dairy,
    device: p.c.device,
    expires: new Date(Date.now() + 60000),
  });
  await assert.rejects(
    identity({
      headers: { cookie: `dd_session=${token}` },
      header: () => `${p.c.user}/${p.c.dairy}/${p.c.device}`,
    } as any),
    { code: "EMAIL_VERIFICATION_REQUIRED" },
  );
  await verifyPending(p);
  await assert.rejects(
    identity({
      headers: { cookie: `dd_session=${token}` },
      header: () => `${p.c.user}/${p.c.dairy}/${p.c.device}`,
    } as any),
    { status: 401 },
  );
  const result = await loginFlow({
    email: p.a.email,
    password: p.a.password,
    device: p.a.device,
  });
  assert.ok(!("code" in result));
  assert.equal(sends.mock.callCount(), 0);
});
test("migration is dry-run, idempotent, preserves verified users, credentials and tenant records", async () => {
  const a = credentials(),
    c = await register(a);
  await User.collection.updateOne({ _id: c.user } as any, {
    $unset: { isEmailVerified: 1, emailVerifiedAt: 1, passwordChangedAt: 1 },
  });
  const before = await User.collection.findOne({ _id: c.user } as any);
  const dairy = JSON.stringify(await Dairy.findById(c.dairy));
  await migrateEmailVerification(false);
  assert.equal(
    (await User.collection.findOne({ _id: c.user } as any))!.isEmailVerified,
    undefined,
  );
  await migrateEmailVerification(true);
  await migrateEmailVerification(true);
  const after = await User.collection.findOne({ _id: c.user } as any);
  assert.equal(after!.isEmailVerified, false);
  assert.equal(after!.hash, before!.hash);
  assert.equal(JSON.stringify(await Dairy.findById(c.dairy)), dairy);
  await verifiedFixture(c.user);
  const timestamp = (await User.findById(c.user))!.emailVerifiedAt!.getTime();
  await migrateEmailVerification(true);
  assert.equal(
    (await User.findById(c.user))!.emailVerifiedAt!.getTime(),
    timestamp,
  );
});
test("forgot password uses generic response for absent accounts and provider failures", async (t) => {
  const p = await pending(),
    absent = credentials().email;
  const exists = await forgotPassword({ email: p.a.email });
  assert.ok(resetInbox.get(p.a.email));
  const missing = await forgotPassword({ email: absent });
  assert.deepEqual(missing, exists);
  assert.equal(resetInbox.has(absent), false);
  const failure = t.mock.method(mailer, "sendPasswordResetEmail", async () => {
    throw new Error("provider secret");
  });
  assert.deepEqual(await forgotPassword({ email: p.a.email }), exists);
  failure.mock.restore();
  assert.ok(
    (recoveryPrivacy.wait as any).mock.calls.every(
      (c: any) => c.arguments[0] > 0,
    ),
  );
});
test("reset consumes token, revokes sessions and challenges, sends confirmation, never verifies email", async (t) => {
  const p = await pending();
  await forgotPassword({ email: p.a.email });
  const token = resetInbox.get(p.a.email)!;
  await Session.create({
    _id: hash(randomUUID()),
    user: p.c.user,
    dairy: p.c.dairy,
    expires: new Date(Date.now() + 60000),
  });
  const notification = t.mock.method(
    mailer,
    "sendPasswordChangedEmail",
    async () => {},
  );
  await resetPassword({
    token,
    newPassword: "A-new-password-2026!",
    confirmPassword: "A-new-password-2026!",
  });
  assert.equal(await Session.countDocuments({ user: p.c.user }), 0);
  assert.equal(await VerificationTicket.countDocuments({ user: p.c.user }), 0);
  const user = await User.findById(p.c.user);
  assert.equal(user!.isEmailVerified, false);
  assert.ok(user!.passwordChangedAt);
  assert.equal(user!.authVersion, 1);
  assert.equal(notification.mock.callCount(), 1);
  await assert.rejects(
    resetPassword({ token, password: "A-new-password-2026!" }),
    { code: "INVALID_RESET_TOKEN" },
  );
  const login = await loginFlow({
    email: p.a.email,
    password: "A-new-password-2026!",
    device: p.a.device,
  });
  assert.ok("code" in login);
});
test("reset expiry, invalid token, replacement, mismatch and concurrent reuse", async () => {
  const p = await pending();
  await forgotPassword({ email: p.a.email });
  const old = resetInbox.get(p.a.email)!;
  await forgotPassword({ email: p.a.email });
  const token = resetInbox.get(p.a.email)!;
  await assert.rejects(resetPassword({ token: old, password: p.a.password }), {
    code: "INVALID_RESET_TOKEN",
  });
  await assert.rejects(
    resetPassword({ token: "ff".repeat(32), password: p.a.password }),
    { code: "INVALID_RESET_TOKEN" },
  );
  await assert.rejects(
    resetPassword({
      token,
      newPassword: p.a.password,
      confirmPassword: "Mismatch-password-2026!",
    }),
  );
  await PasswordReset.updateOne({ _id: p.c.user }, { expires: new Date(0) });
  await assert.rejects(resetPassword({ token, password: p.a.password }), {
    code: "RESET_TOKEN_EXPIRED",
  });
  await forgotPassword({ email: p.a.email });
  const fresh = resetInbox.get(p.a.email)!;
  const result = await Promise.allSettled([
    resetPassword({ token: fresh, password: p.a.password }),
    resetPassword({ token: fresh, password: p.a.password }),
  ]);
  assert.equal(result.filter((r) => r.status === "fulfilled").length, 1);
});
test("verification cannot manufacture membership, role or dairy approval", async () => {
  const p = await pending();
  const c = await verifyPending(p);
  assert.equal((await checkedContext(c)).role, "owner");
  await assert.rejects(checkedContext({ ...c, dairy: randomUUID() }), {
    status: 403,
  });
  // This project has no approval/suspension fields or routes; do not introduce them.
  const dairy = await Dairy.findById(c.dairy);
  assert.equal(dairy!.get("status"), undefined);
});
test("Brevo API sends once with bounded timeout and sanitized failures", async (t) => {
  const stub = t.mock.method(
    globalThis,
    "fetch",
    async (_url: unknown, init: any) => {
      assert.equal(_url, "https://api.brevo.com/v3/smtp/email");
      assert.ok(init.signal);
      assert.equal(init.redirect, "error");
      const body = JSON.parse(init.body);
      assert.equal(body.removeTrackingPixel, true);
      assert.ok(body.textContent);
      return new Response("{}", { status: 201 });
    },
  );
  await sendEmail("recipient@example.test", verificationTemplate("000123", 5));
  assert.equal(stub.mock.callCount(), 1);
  stub.mock.mockImplementation(
    async () => new Response("private credential details", { status: 401 }),
  );
  await assert.rejects(
    sendEmail("recipient@example.test", verificationTemplate("000123", 5)),
    { message: "Email delivery is temporarily unavailable" },
  );
  stub.mock.mockImplementation(async () => {
    throw new Error("network private detail");
  });
  await assert.rejects(
    sendEmail("recipient@example.test", verificationTemplate("000123", 5)),
    { message: "Email delivery is temporarily unavailable" },
  );
});
test("SMTP requires STARTTLS, validates certificates and never falls back to API", async (t) => {
  process.env.EMAIL_PROVIDER = "brevo-smtp";
  process.env.BREVO_SMTP_USER = "smtp-user";
  process.env.BREVO_SMTP_KEY = "synthetic-smtp-password";
  let calls = 0;
  let fail = false;
  const stub = t.mock.method(nodemailer, "createTransport", (options: any) => {
    assert.equal(options.port, 587);
    assert.equal(options.secure, false);
    assert.equal(options.requireTLS, true);
    assert.equal(options.tls.rejectUnauthorized, true);
    return {
      close() {},
      sendMail: async () => {
        calls++;
        if (fail) throw new Error("smtp credentials secret");
        return { accepted: ["recipient@example.test"] };
      },
    } as any;
  });
  const noAPI = t.mock.method(globalThis, "fetch", async () => {
    throw new Error("Unexpected fallback");
  });
  try {
    await sendEmail(
      "recipient@example.test",
      verificationTemplate("000123", 5),
    );
    fail = true;
    await assert.rejects(
      sendEmail("recipient@example.test", verificationTemplate("000123", 5)),
      { message: "Email delivery is temporarily unavailable" },
    );
    assert.equal(calls, 2);
    assert.equal(stub.mock.callCount(), 1);
    assert.equal(noAPI.mock.callCount(), 0);
    process.env.BREVO_SMTP_KEY = "xkeysib-synthetic-rest-key";
    assert.throws(emailConfig);
  } finally {
    process.env.EMAIL_PROVIDER = "brevo-api";
  }
});
test("email templates escape input and link only to configured trusted frontend", () => {
  const html = resetTemplate(
    'https://example.test/reset-password?token=abc&x="<script>',
    15,
  ).html;
  assert.ok(!html.includes("<script>"));
  assert.ok(html.includes("&amp;"));
  assert.throws(() => {
    const prior = process.env.FRONTEND_URL;
    try {
      process.env.FRONTEND_URL = "https://user:pass@example.test";
      emailConfig();
    } finally {
      process.env.FRONTEND_URL = prior;
    }
  });
  assert.equal(challengeConfig().expiry, 300000);
});
