import { randomUUID, randomBytes } from "node:crypto";
import { z } from "zod";
import type { Request, Response } from "express";
import {
  defaults,
  role,
  emailSchema as email,
  registrationSchema,
  loginSchema,
  memberSchema,
  resetSchema,
  forgotSchema,
} from "@dairysync/domain";
import {
  Fault,
  AdminEvent,
  lock,
  Dairy,
  Device,
  Membership,
  Session,
  User,
  PasswordReset,
  check,
  hash,
  password,
  transaction,
  verify,
  write,
  type Context,
} from "./db";
import { beginVerification, VerificationTicket } from "./email-verification";
import { challengeConfig } from "./email/config";
import { mailer } from "./email/service";
const dummyHash = password(randomBytes(32).toString("hex"));
export const registerSchema = registrationSchema;
export const cookie = "dd_session";
export const tokenOf = (req: Request) =>
  /(?:^|;\s*)dd_session=([a-f0-9]{64})(?:;|$)/.exec(
    req.headers.cookie || "",
  )?.[1] || "";
export async function register(raw: unknown, demo = false) {
  const a = registerSchema.parse(raw),
    pass = await password(a.password);
  return transaction(async (s) => {
    const user = randomUUID(),
      dairy = randomUUID();
    await User.create([{ _id: user, email: a.email, hash: pass }], {
      session: s,
    });
    const settings = { ...defaults, name: a.name, village: a.village };
    await Dairy.create(
      [
        {
          _id: dairy,
          settings,
          demo,
          ownerEmail: a.email,
          registeredAt: new Date(),
          changedAt: new Date(),
          status: demo ? "approved" : "pending",
        },
      ],
      { session: s },
    );
    if (!demo)
      await AdminEvent.create(
        [{ action: "submitted", dairy, status: "pending" }],
        { session: s },
      );
    await Membership.create([{ user, dairy, role: "owner" }], { session: s });
    const c = { user, dairy, role: "owner", device: a.device };
    await write(c, s, "settings", settings, { id: "settings" });
    return c;
  });
}
export async function authenticate(raw: unknown) {
  const a = loginSchema.parse(raw);
  const user = await User.findOne({ email: a.email });
  const valid = await verify(a.password, user?.hash || (await dummyHash));
  check(user && !user.platformRole && valid, "Check email and password", 401);
  if (!user.hash.startsWith("$argon2id$")) {
    await User.updateOne(
      { _id: user.id, hash: user.hash },
      { $set: { hash: await password(a.password) } },
    );
  }
  const membership = await Membership.findOne({
    user: user.id,
    ...(a.dairy ? { dairy: a.dairy } : {}),
  });
  check(membership, "Membership unavailable", 403);
  check(
    process.env.NODE_ENV !== "production" ||
      !(await Dairy.findById(membership.dairy))?.demo,
    "Demo accounts are disabled",
    403,
  );
  return {
    user: user.id as string,
    dairy: membership.dairy!,
    role: membership.role!,
    device: a.device,
    authVersion: user.authVersion ?? 0,
  };
}
export async function checkedContext(c: Context): Promise<Context> {
  const member = await Membership.findOne({ user: c.user, dairy: c.dairy });
  check(
    member && role.safeParse(member.role).success,
    "Membership unavailable",
    403,
  );
  const dairy = await Dairy.findById(c.dairy);
  check(dairy, "Dairy unavailable", 403);
  check(
    process.env.NODE_ENV !== "production" || !dairy.demo,
    "Demo accounts are disabled",
    403,
  );
  return { ...c, role: member.role! };
}
export async function registrationFlow(raw: unknown) {
  const a = registerSchema.parse(raw);
  let c: Context;
  try {
    c = await register(a);
  } catch (e) {
    if ((e as { code?: number }).code !== 11000) throw e;
    // A password-proven retry may recover only the existing pending account.
    const existing = await User.findOne({ email: a.email });
    if (
      !existing ||
      existing.isEmailVerified ||
      !(await verify(a.password, existing.hash))
    )
      throw new Fault(
        "Account already exists. Sign in or reset your password.",
        409,
        "ACCOUNT_EXISTS",
      );
    c = await authenticate({
      email: a.email,
      password: a.password,
      device: a.device,
    });
  }
  return beginVerification(c);
}
export async function loginFlow(raw: unknown) {
  const c = await authenticate(raw);
  const user = await User.findById(c.user);
  return user?.isEmailVerified === true ? c : beginVerification(c);
}
export async function grant(req: Request, res: Response, c: Context) {
  c = await checkedContext(c);
  const token = randomBytes(32).toString("hex"),
    expires = new Date(
      Date.now() +
        z.coerce
          .number()
          .positive()
          .max(12)
          .default(12)
          .parse(process.env.OFFLINE_HOURS) *
          3600000,
    );
  await transaction(async (s) => {
    const version = c.authVersion ?? 0;
    const current = await User.findOneAndUpdate(
      {
        _id: c.user,
        isEmailVerified: true,
        $or: [
          { authVersion: version },
          ...(version === 0 ? [{ authVersion: { $exists: false } }] : []),
        ],
      },
      { $inc: { sessionCounter: 1 } },
      { session: s },
    );
    check(current, "Credentials changed. Sign in again.", 401);
    await Session.deleteOne({ _id: hash(tokenOf(req)) }, { session: s });
    await Session.create(
      [
        {
          _id: hash(token),
          user: c.user,
          dairy: c.dairy,
          device: c.device,
          expires,
          authVersion: c.authVersion ?? 0,
        },
      ],
      { session: s },
    );
    await Device.updateOne(
      { dairy: c.dairy, user: c.user, id: c.device },
      { $set: { seen: new Date() }, $setOnInsert: { pending: 0 } },
      { session: s, upsert: true },
    );
  });
  res.cookie(cookie, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "strict",
    path: "/",
    expires,
  });
  const account = await Dairy.findById(c.dairy);
  return {
    ...c,
    expires: expires.toISOString(),
    demo: !!account?.demo,
    status: account?.status ?? "unclassified",
  };
}
export async function identity(req: Request): Promise<Context> {
  const session = await Session.findOne({
    _id: hash(tokenOf(req)),
    expires: { $gt: new Date() },
  });
  check(session, "Sign in to continue. Local entries are preserved.", 401);
  check(!session.admin, "Dairy membership required", 403);
  const user = await User.findById(session.user);
  check(
    user &&
      !user.platformRole &&
      (user.authVersion ?? 0) === (session.authVersion ?? 0),
    "Sign in again",
    401,
  );
  if (user.isEmailVerified !== true)
    throw new Fault(
      "Verify your email before continuing",
      403,
      "EMAIL_VERIFICATION_REQUIRED",
    );
  const member = await Membership.findOne({
    dairy: session.dairy,
    user: session.user,
  });
  check(member, "Membership unavailable", 403);
  check(role.safeParse(member.role).success, "Membership unavailable", 403);
  if (process.env.NODE_ENV === "production")
    check(
      !(await Dairy.findById(session.dairy))?.demo,
      "Demo accounts are disabled",
      403,
    );
  check(
    req.header("X-Workspace") ===
      session.user + "/" + session.dairy + "/" + session.device,
    "This tab belongs to a different session. Sign in again.",
    401,
  );
  return {
    user: session.user!,
    dairy: session.dairy!,
    device: session.device!,
    role: member.role!,
  };
}

// Only a trusted deployment administrator calls this after verifying account ownership.
// No public endpoint issues tokens or reveals whether an email exists.
export async function issuePasswordReset(rawEmail: string) {
  const address = email.parse(rawEmail),
    token = randomBytes(32).toString("hex");
  await transaction(async (s) => {
    const user = await User.findOneAndUpdate(
      { email: address },
      { $inc: { sessionCounter: 1 } },
      { session: s },
    );
    check(user, "Account unavailable", 404);
    await PasswordReset.findOneAndUpdate(
      { _id: user.id },
      {
        tokenHash: hash(token),
        expires: new Date(Date.now() + challengeConfig().resetExpiry),
      },
      { upsert: true, session: s },
    );
  });
  return token;
}
export async function resetPassword(raw: unknown) {
  const a = resetSchema.parse(raw);
  const nextHash = await password((a.newPassword || a.password)!);
  const changedEmail = await transaction(async (s) => {
    const reset = await PasswordReset.findOne({
      tokenHash: hash(a.token),
    }).session(s);
    if (!reset)
      throw new Fault(
        "Reset link is invalid or expired",
        400,
        "INVALID_RESET_TOKEN",
      );
    if (!reset.expires || reset.expires.getTime() <= Date.now())
      throw new Fault(
        "Reset link expired. Request a new link.",
        400,
        "RESET_TOKEN_EXPIRED",
      );
    await PasswordReset.deleteOne(
      { _id: reset.id, tokenHash: hash(a.token) },
      { session: s },
    );
    await User.updateOne(
      { _id: reset.id },
      {
        $set: { hash: nextHash, passwordChangedAt: new Date() },
        $inc: { authVersion: 1 },
      },
      { session: s },
    );
    await Session.deleteMany({ user: reset.id }, { session: s });
    await VerificationTicket.deleteMany({ user: reset.id }, { session: s });
    return (await User.findById(reset.id).session(s))!.email;
  });
  try {
    await mailer.sendPasswordChangedEmail(changedEmail);
  } catch {
    /* Password remains changed. Never expose provider details. */
  }
  return { reset: true };
}
export async function addMember(c: Context, raw: unknown) {
  check(c.role === "owner", "Owner access required", 403);
  const a = memberSchema.parse(raw);
  return transaction(async (s) => {
    let user = await User.findOne({ email: a.email }).session(s);
    await lock(c, s);
    check(!user?.platformRole, "Account unavailable", 403);
    if (!user) {
      check(a.password, "New accounts require a temporary password");
      [user] = await User.create(
        [
          {
            _id: randomUUID(),
            email: a.email,
            hash: await password(a.password),
          },
        ],
        { session: s },
      );
    }
    await Membership.create([{ dairy: c.dairy, user: user.id, role: a.role }], {
      session: s,
    });
    return write(c, s, "audit", {
      operation: "membership added",
      subject: user.id,
      role: a.role,
    });
  });
}

// The same bounded delay applies to existing, absent and delivery-failure cases.
export const recoveryPrivacy = {
  wait: (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)),
};
export async function forgotPassword(raw: unknown) {
  const { email: address } = forgotSchema.parse(raw),
    started = Date.now();
  try {
    const token = await issuePasswordReset(address);
    await mailer.sendPasswordResetEmail(address, token);
  } catch {
    /* Generic public response; no recipient/provider/credential details. */
  }
  await recoveryPrivacy.wait(Math.max(0, 11000 - (Date.now() - started)));
  return {
    message:
      "If an account exists with this email address, a password reset link will be sent shortly.",
  };
}
