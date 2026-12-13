import mongoose, { Schema, type ClientSession } from "mongoose";
import {
  createHmac,
  randomBytes,
  randomInt,
  randomUUID,
  timingSafeEqual,
} from "node:crypto";
import {
  verificationSchema,
  resendSchema,
  type VerificationRequired,
} from "@dairysync/domain";
import { User, Session, Fault, hash, transaction, type Context } from "./db";
import { challengeConfig } from "./email/config";
import { mailer } from "./email/service";

export const EmailVerification = mongoose.model(
  "EmailVerification",
  new Schema(
    {
      _id: String,
      email: String,
      challengeId: String,
      otpHash: { type: String, select: false },
      expires: Date,
      attempts: { type: Number, default: 0 },
      lastSent: Date,
      windowStart: Date,
      sends: { type: Number, default: 0 },
      failures: { type: Number, default: 0 },
    },
    { versionKey: false },
  ),
);
export const VerificationTicket = mongoose.model(
  "VerificationTicket",
  new Schema(
    {
      _id: String,
      user: String,
      dairy: String,
      device: String,
      authVersion: Number,
      email: String,
      expires: { type: Date, expires: 0 },
    },
    { versionKey: false },
  ).index({ user: 1 }),
);
export function otpHash(
  user: string,
  email: string,
  challenge: string,
  otp: string,
) {
  return createHmac("sha256", Buffer.from(challengeConfig().secret, "hex"))
    .update(JSON.stringify(["verify-email", user, email, challenge, otp]))
    .digest("hex");
}
export const generateOTP = () =>
  randomInt(0, 1000000).toString().padStart(6, "0");
export const maskedEmail = (email: string) => {
  const [local, domain] = email.split("@");
  return local.slice(0, 1) + "***@" + domain;
};
async function lockUser(c: Context, s: ClientSession) {
  const user = await User.findOneAndUpdate(
    { _id: c.user },
    { $inc: { sessionCounter: 1 } },
    { session: s },
  );
  if (!user || (user.authVersion ?? 0) !== (c.authVersion ?? 0))
    throw new Fault(
      "Sign in again to verify your email",
      401,
      "INVALID_VERIFICATION_CHALLENGE",
    );
  if (user.isEmailVerified === true)
    throw new Fault(
      "Email already verified. Sign in again.",
      409,
      "EMAIL_ALREADY_VERIFIED",
    );
  return user;
}
async function reserve(c: Context, s: ClientSession, resend: boolean) {
  const user = await lockUser(c, s),
    config = challengeConfig(),
    now = Date.now();
  let state = await EmailVerification.findById(c.user)
    .select("+otpHash")
    .session(s);
  if (!state)
    state = new EmailVerification({
      _id: c.user,
      email: user.email,
      windowStart: new Date(now),
      sends: 0,
      failures: 0,
      attempts: 0,
    });
  if (!state.windowStart || state.windowStart.getTime() <= now - 3600000) {
    state.windowStart = new Date(now);
    state.sends = 0;
    state.failures = 0;
  }
  const retry = Math.max(
    0,
    (state.lastSent?.getTime() || 0) + config.cooldown - now,
  );
  if (
    retry ||
    (state.sends ?? 0) >= config.hourly ||
    (state.failures ?? 0) >= config.hourly * config.attempts
  ) {
    const wait = Math.ceil(
      (retry || state.windowStart!.getTime() + 3600000 - now) / 1000,
    );
    if (resend)
      throw new Fault(
        retry
          ? "Wait before requesting another code"
          : "Email verification limit reached. Try again later.",
        429,
        retry ? "OTP_RESEND_COOLDOWN" : "RATE_LIMIT_EXCEEDED",
        wait,
      );
    return {
      email: user.email,
      state,
      otp: "",
      retryAt: new Date(now + wait * 1000),
    };
  }
  let otp = generateOTP();
  // Never accidentally reissue the immediately previous six-digit value.
  while (
    state.otpHash &&
    state.challengeId &&
    state.otpHash === otpHash(c.user, user.email, state.challengeId, otp)
  )
    otp = generateOTP();
  state.email = user.email;
  state.challengeId = randomUUID();
  state.otpHash = otpHash(c.user, user.email, state.challengeId, otp);
  state.expires = new Date(now + config.expiry);
  state.attempts = 0;
  state.lastSent = new Date(now);
  state.sends = (state.sends ?? 0) + 1;
  await state.save({ session: s });
  return {
    email: user.email,
    state,
    otp,
    retryAt: new Date(now + config.cooldown),
  };
}
async function deliver(
  result: Awaited<ReturnType<typeof reserve>>,
  ticket: string,
  expires: Date,
): Promise<VerificationRequired> {
  let delivery: VerificationRequired["delivery"] = result.otp
    ? "sent"
    : "cooldown";
  if (result.otp) {
    try {
      await mailer.sendVerificationOTP(result.email, result.otp);
    } catch {
      delivery = "failed";
    }
  }
  return {
    code: "EMAIL_VERIFICATION_REQUIRED",
    verificationChallenge: ticket,
    maskedEmail: maskedEmail(result.email),
    expiresAt: (result.state.expires || new Date()).toISOString(),
    resendAt: result.retryAt.toISOString(),
    challengeExpiresAt: expires.toISOString(),
    delivery,
    ...(delivery === "failed" ? { deliveryCode: "EMAIL_DELIVERY_FAILED" } : {}),
  };
}
export async function beginVerification(c: Context) {
  const token = randomBytes(32).toString("hex"),
    expires = new Date(Date.now() + 15 * 60000);
  const result = await transaction(async (s) => {
    const reserved = await reserve(c, s, false);
    // Keep at most one current login challenge per device; other devices remain independent.
    await VerificationTicket.deleteMany(
      { user: c.user, device: c.device },
      { session: s },
    );
    await VerificationTicket.create(
      [{ _id: hash(token), ...c, email: reserved.email, expires }],
      { session: s },
    );
    return reserved;
  });
  return deliver(result, token, expires);
}
async function ticketContext(token: string, s: ClientSession) {
  const ticket = await VerificationTicket.findOne({
    _id: hash(token),
    expires: { $gt: new Date() },
  }).session(s);
  if (!ticket)
    throw new Fault(
      "Verification session expired. Sign in again.",
      401,
      "INVALID_VERIFICATION_CHALLENGE",
    );
  const c: Context = {
    user: ticket.user!,
    dairy: ticket.dairy!,
    device: ticket.device!,
    role: "",
    authVersion: ticket.authVersion ?? 0,
  };
  return { c, ticket };
}
export async function resendOTP(raw: unknown) {
  const a = resendSchema.parse(raw);
  const result = await transaction(async (s) => {
    const { c, ticket } = await ticketContext(a.verificationChallenge, s);
    const reserved = await reserve(c, s, true);
    if (reserved.email !== ticket.email)
      throw new Fault("Sign in again", 401, "INVALID_VERIFICATION_CHALLENGE");
    return { reserved, expires: ticket.expires! };
  });
  return deliver(result.reserved, a.verificationChallenge, result.expires);
}
export async function verifyEmail(raw: unknown): Promise<Context> {
  const a = verificationSchema.parse(raw),
    config = challengeConfig();
  const result = await transaction(async (s) => {
    const { c, ticket } = await ticketContext(a.verificationChallenge, s);
    const user = await lockUser(c, s);
    const state = await EmailVerification.findById(c.user)
      .select("+otpHash")
      .session(s);
    if (
      !state ||
      state.email !== user.email ||
      ticket.email !== user.email ||
      !state.expires ||
      state.expires.getTime() <= Date.now()
    )
      return { error: "OTP_EXPIRED" } as const;
    if (
      (state.attempts ?? 0) >= config.attempts ||
      (state.failures ?? 0) >= config.hourly * config.attempts
    )
      return { error: "OTP_ATTEMPTS_EXCEEDED" } as const;
    const expected = otpHash(c.user, user.email, state.challengeId!, a.otp);
    if (
      !state.otpHash ||
      !timingSafeEqual(
        Buffer.from(expected, "hex"),
        Buffer.from(state.otpHash, "hex"),
      )
    ) {
      state.attempts = (state.attempts ?? 0) + 1;
      state.failures = (state.failures ?? 0) + 1;
      await state.save({ session: s });
      return {
        error:
          state.attempts >= config.attempts
            ? "OTP_ATTEMPTS_EXCEEDED"
            : "INVALID_OTP",
      } as const;
    }
    await User.updateOne(
      { _id: c.user },
      {
        $set: { isEmailVerified: true, emailVerifiedAt: new Date() },
        $inc: { authVersion: 1 },
      },
      { session: s },
    );
    await Session.deleteMany({ user: c.user }, { session: s });
    await EmailVerification.updateOne(
      { _id: c.user },
      { $unset: { otpHash: 1, challengeId: 1, expires: 1 } },
      { session: s },
    );
    await VerificationTicket.deleteMany({ user: c.user }, { session: s });
    return { c: { ...c, authVersion: (c.authVersion ?? 0) + 1 } };
  });
  if (result.error)
    throw new Fault(
      {
        OTP_EXPIRED: "Code expired. Request another code.",
        OTP_ATTEMPTS_EXCEEDED:
          "Too many incorrect codes. Request a new code when allowed.",
        INVALID_OTP: "Incorrect verification code",
      }[result.error],
      400,
      result.error,
    );
  return result.c!;
}
