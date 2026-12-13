import { randomBytes } from "node:crypto";
import { Router, json, type RequestHandler } from "express";
import { z } from "zod";
import { emailSchema } from "@dairysync/domain";
import {
  AdminEvent,
  Dairy,
  Session,
  User,
  check,
  hash,
  password,
  verify,
  transaction,
  Fault,
} from "./db";
import { tokenOf, cookie } from "./auth";
import { limiter, accountLimiter } from "./limits";
import { mailer } from "./email/service";
import {credentialRouter} from "./admin-credentials";

const fields =
  "_id settings.name settings.village ownerEmail registeredAt changedAt changedBy status reason";
export const accountStatus: RequestHandler = async (req, res) => {
  const c = res.locals.context;
  const d = await Dairy.findById(c.dairy).select(fields).lean();
  check(d, "Account unavailable", 403);
  const session = await Session.findById(hash(tokenOf(req)));
  check(session?.expires, "Sign in again", 401);
  res.json({
    status: d.status ?? "unclassified",
    name: d.settings.name,
    village: d.settings.village,
    registeredAt: d.registeredAt,
    changedAt: d.changedAt,
    reason: d.reason,
    email: c.role === "owner" ? d.ownerEmail : undefined,
    expires: session.expires,
  });
};
export const requireApproval: RequestHandler = async (_, res, next) => {
  if (
    !(await Dairy.exists({ _id: res.locals.context.dairy, status: "approved" }))
  )
    throw new Fault("Account approval required", 403, "DAIRY_BLOCKED");
  next();
};
const router = Router();
export const adminRouter = router;
const dummy = password(randomBytes(32).toString("hex"));
router.use(json({ limit: "8kb", inflate: false }));
router.post(
  "/login",
  limiter("admin-login", 12, 900000),
  accountLimiter,
  async (req, res) => {
    const input = z
      .object({ email: emailSchema, password: z.string().min(1).max(128) })
      .strict()
      .parse(req.body);
    const user = await User.findOne({
      email: input.email,
      platformRole: "super_admin",
    });
    const valid = await verify(input.password, user?.hash ?? (await dummy));
    if (!valid || !user) {
      await AdminEvent.create({ action: "login_failed" });
      throw new Fault("Check email and password", 401);
    }
    const token = randomBytes(32).toString("hex"),
      expires = new Date(Date.now() + 3600000);
    await transaction(async (s) => {
      await Session.deleteOne({ _id: hash(tokenOf(req)) }, { session: s });
      await Session.create(
        [
          {
            _id: hash(token),
            admin: true,
            user: user.id,
            authVersion: user.authVersion,
            expires,
          },
        ],
        { session: s },
      );
      await AdminEvent.create([{ action: "login", admin: user.id }], {
        session: s,
      });
    });
    res
      .cookie(cookie, token, {
        httpOnly: true,
        secure: process.env.NODE_ENV === "production",
        sameSite: "strict",
        expires,
        path: "/",
      })
      .json({ email: user.email });
  },
);
router.use(
  async (req, res, next) => {
    const session = await Session.findOne({
      _id: hash(tokenOf(req)),
      expires: { $gt: new Date() },
    });
    check(session, "Sign in again", 401);
    check(session.admin, "Administrator access required", 403);
    const admin = await User.findOne({
      _id: session.user,
      platformRole: "super_admin",
      authVersion: session.authVersion,
    }).select("email");
    check(admin, "Administrator access required", 403);
    res.locals.context = {
      user: admin.id,
      email: admin.email,
      expires: session.expires,
    };
    next();
  },
  limiter("admin-user", 180, 60000, true),
);
const statuses = z.enum(["pending", "approved", "rejected", "suspended"]);
router.use("/credentials",credentialRouter);
const page = z.coerce.number().int().min(1).max(100000).default(1);
const size = 15;
router.get("/dashboard", async (_, res) => {
  const today = new Date();
  today.setUTCHours(0, 0, 0, 0);
  const [counts, received, recent, approved, events] = await Promise.all([
    Dairy.aggregate([{ $group: { _id: "$status", count: { $sum: 1 } } }]),
    Dairy.countDocuments({ registeredAt: { $gte: today } }),
    Dairy.find().select(fields).sort({ registeredAt: -1 }).limit(5),
    Dairy.find({ status: "approved" })
      .select(fields)
      .sort({ changedAt: -1 })
      .limit(5),
    AdminEvent.find().sort({ at: -1 }).limit(5),
  ]);
  res.json({
    counts: Object.fromEntries(
      counts.map((x) => [x._id ?? "unclassified", x.count]),
    ),
    received,
    recent,
    approved,
    events,
    email: res.locals.context.email,
    expires: res.locals.context.expires,
  });
});
router.get("/dairies", async (req, res) => {
  const q = z
    .object({
      page,
      status: statuses.optional(),
      q: z.string().trim().max(80).optional(),
      sort: z.enum(["oldest", "newest"]).default("newest"),
    })
    .strict()
    .parse(req.query);
  const search = new RegExp(
    (q.q ?? "").replace(/[.*+?^$()|[\]\\]/g, "\\$&"),
    "i",
  );
  const filter = {
    ...(q.status && { status: q.status }),
    ...(q.q && {
      $or: [
        { "settings.name": search },
        { "settings.village": search },
        { ownerEmail: search },
      ],
    }),
  };
  const [items, total] = await Promise.all([
    Dairy.find(filter)
      .select(fields)
      .sort({ registeredAt: q.sort === "oldest" ? 1 : -1, _id: 1 })
      .skip((q.page - 1) * size)
      .limit(size),
    Dairy.countDocuments(filter),
  ]);
  res.json({ items, total, size });
});
router.get("/audit", async (req, res) => {
  const q = z
    .object({
      page,
      action: z
        .string()
        .regex(/^[a-z_]{1,32}$/)
        .optional(),
      dairy: z.uuid().optional(),
    })
    .strict()
    .parse(req.query);
  const filter = {
    ...(q.action && { action: q.action }),
    ...(q.dairy && { dairy: q.dairy }),
  };
  const [items, total] = await Promise.all([
    AdminEvent.find(filter)
      .sort({ at: -1, _id: -1 })
      .skip((q.page - 1) * size)
      .limit(size),
    AdminEvent.countDocuments(filter),
  ]);
  res.json({ items, total, size });
});
router.get("/dairies/:id", async (req, res) => {
  const item = await Dairy.findById(z.uuid().parse(req.params.id)).select(
    fields,
  );
  check(item, "Dairy not found", 404);
  res.json(item);
});
const transitions = {
  approve: ["pending", "approved"],
  reject: ["pending", "rejected"],
  suspend: ["approved", "suspended"],
  reactivate: ["suspended", "approved"],
} as const;
router.post("/dairies/:id/:action", async (req, res) => {
  const dairy = z.uuid().parse(req.params.id);
  const action = z
    .enum(["approve", "reject", "suspend", "reactivate"])
    .parse(req.params.action);
  const [previous, status] = transitions[action];
  const { reason, version } = z
    .object({
      reason: z.string().trim().max(500).optional(),
      version: z.iso.datetime(),
    })
    .strict()
    .parse(req.body);
  if (action === "reject" || action === "suspend")
    check(
      reason && reason.length >= 8,
      "Provide a reason of at least eight characters",
    );
  const admin = res.locals.context.user;
  const result = await transaction(async (s) => {
    const d = await Dairy.findById(dairy).session(s);
    check(d, "Dairy not found", 404);
    check(
      d.status === previous && d.changedAt?.toISOString() === version,
      "Status changed. Refresh and review again.",
      409,
    );
    check(d.ownerEmail, "Owner requires review", 409);
    const owner = await User.findOne({ email: d.ownerEmail }).session(s);
    if (action === "approve")
      check(owner?.isEmailVerified, "Owner must verify their email first", 409);
    d.status = status;
    d.changedBy = admin;
    d.changedAt = new Date(Math.max(Date.now(), d.changedAt.getTime() + 1));
    d.reason = reason || undefined;
    await d.save({ session: s });
    await AdminEvent.create(
      [{ action, admin, dairy, previous, status, reason }],
      { session: s },
    );
    return owner?.isEmailVerified ? owner.email : null;
  });
  if (result)
    await mailer
      .sendStatus(result, status)
      .catch(() => console.warn("Account email delivery failed"));
  res.json({ status });
});
