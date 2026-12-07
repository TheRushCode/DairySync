import { randomUUID, randomBytes } from "node:crypto";
import type { Request, Response } from "express";
import { z } from "zod";
import { defaults, short, role } from "@dairysync/domain";
import {
  Dairy,
  Device,
  Membership,
  Session,
  User,
  check,
  hash,
  password,
  transaction,
  verify,
  write,
  type Context,
} from "./db";
const email = z
  .email()
  .max(180)
  .transform((s) => s.toLowerCase());
const secret = z.string().min(12).max(128);
const credentials = z.object({ email, password: secret, device: z.uuid() });
export const registerSchema = credentials.extend({
  name: short,
  village: short,
});
export const cookie = "dd_session";
export const tokenOf = (req: Request) =>
  /\bdd_session=([a-f0-9]{64})(?:;|$)/.exec(req.headers.cookie || "")?.[1] ||
  "";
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
  const a = credentials
    .extend({ dairy: z.string().max(100).optional() })
    .parse(raw);
  const user = await User.findOne({ email: a.email });
  const valid = await verify(
    a.password,
    user?.hash || "00000000000000000000000000000000:" + "00".repeat(64),
  );
  check(user && valid, "Check email and password", 401);
  const membership = await Membership.findOne({
    user: user.id,
    ...(a.dairy ? { dairy: a.dairy } : {}),
  });
  check(membership, "Membership unavailable", 403);
  return {
    user: user.id as string,
    dairy: membership.dairy!,
    role: membership.role!,
    device: a.device,
  };
}
export async function grant(req: Request, res: Response, c: Context) {
  const token = randomBytes(32).toString("hex"),
    expires = new Date(Date.now() + 12 * 3600000);
  await transaction(async (s) => {
    await Session.deleteOne({ _id: hash(tokenOf(req)) }, { session: s });
    await Session.create(
      [
        {
          _id: hash(token),
          user: c.user,
          dairy: c.dairy,
          device: c.device,
          expires,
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
  const member = await Membership.findOne({
    dairy: session.dairy,
    user: session.user,
  });
  check(member, "Membership unavailable", 403);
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
export async function addMember(c: Context, raw: unknown) {
  check(c.role === "owner", "Owner access required", 403);
  const a = z
    .object({ email, password: secret.optional(), role })
    .strict()
    .parse(raw);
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
