import { randomUUID, randomBytes } from "node:crypto";
import type { Request, Response } from "express";
import {
  defaults,
  role,
  emailSchema as email,
  registrationSchema,
  loginSchema,
  memberSchema,
  resetSchema,
} from "@dairysync/domain";
import {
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
    await Dairy.create([{ _id: dairy, settings, demo }], { session: s });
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
  check(user && valid, "Check email and password", 401);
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
export async function grant(req: Request, res: Response, c: Context) {
  const token = randomBytes(32).toString("hex"),
    expires = new Date(Date.now() + 12 * 3600000);
  await transaction(async (s) => {
    const version = c.authVersion ?? 0;
    const current = await User.findOneAndUpdate(
      {
        _id: c.user,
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
  return {
    ...c,
    expires: expires.toISOString(),
    demo: !!(await Dairy.findById(c.dairy))?.demo,
  };
}
export async function identity(req: Request): Promise<Context> {
  const session = await Session.findOne({
    _id: hash(tokenOf(req)),
    expires: { $gt: new Date() },
  });
  check(session, "Sign in to continue. Local entries are preserved.", 401);
  const user = await User.findById(session.user);
  check(
    user && (user.authVersion ?? 0) === (session.authVersion ?? 0),
    "Sign in again",
    401,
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
      { tokenHash: hash(token), expires: new Date(Date.now() + 15 * 60000) },
      { upsert: true, session: s },
    );
  });
  return token;
}
export async function resetPassword(raw: unknown) {
  const a = resetSchema.parse(raw);
  const nextHash = await password(a.password);
  await transaction(async (s) => {
    const reset = await PasswordReset.findOneAndDelete(
      { tokenHash: hash(a.token), expires: { $gt: new Date() } },
      { session: s },
    );
    check(reset, "Reset token is invalid or expired", 400);
    await User.updateOne(
      { _id: reset.id },
      { $set: { hash: nextHash }, $inc: { authVersion: 1 } },
      { session: s },
    );
    await Session.deleteMany({ user: reset.id }, { session: s });
  });
  return { reset: true };
}
export async function addMember(c: Context, raw: unknown) {
  check(c.role === "owner", "Owner access required", 403);
  const a = memberSchema.parse(raw);
  return transaction(async (s) => {
    let user = await User.findOne({ email: a.email }).session(s);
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
