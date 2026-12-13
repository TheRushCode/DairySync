import "dotenv/config";
import mongoose, { Schema, type ClientSession } from "mongoose";
import {
  randomUUID,
  randomBytes,
  createCipheriv,
  createDecipheriv,
  createHash,
  scrypt,
  timingSafeEqual,
} from "node:crypto";
import { promisify } from "node:util";
import * as argon2 from "argon2";
import type { Entry, Settings } from "@dairysync/domain";
const crypt = promisify(scrypt);
const options = { versionKey: false } as const;
export const User = mongoose.model(
  "User",
  new Schema(
    {
      _id: String,
      email: { type: String, unique: true, required: true },
      hash: { type: String, required: true },
      authVersion: { type: Number, default: 0 },
      sessionCounter: { type: Number, default: 0 },
      platformRole: { type: String, enum: ["super_admin"] },
      isEmailVerified: { type: Boolean, default: false },
      emailVerifiedAt: { type: Date, default: null },
      passwordChangedAt: { type: Date, default: null },
    },
    options,
  ),
);
export const Dairy = mongoose.model(
  "Dairy",
  new Schema(
    {
      _id: String,
      seq: { type: Number, default: 0 },
      settings: { type: Schema.Types.Mixed, required: true },
      demo: Boolean,
      status: {
        type: String,
        enum: ["pending", "approved", "rejected", "suspended"],
      },
      registeredAt: Date,
      changedAt: Date,
      changedBy: String,
      reason: String,
      ownerEmail: String,
    },
    options,
  )
    .index({ status: 1, registeredAt: -1 })
    .index({ registeredAt: -1 })
    .index({ status: 1, changedAt: -1 })
    .index({ ownerEmail: 1 }),
);
export const AdminEvent = mongoose.model(
  "AdminEvent",
  new Schema(
    {
      action: { type: String, required: true },
      admin: String,
      dairy: String,
      previous: String,
      status: String,
      reason: String,
      at: { type: Date, default: Date.now },
    },
    options,
  )
    .index({ at: -1 })
    .index({ dairy: 1, at: -1 })
    .index({ action: 1, at: -1 }),
);
export const Membership = mongoose.model(
  "DairyMembership",
  new Schema(
    {
      user: { type: String, required: true },
      dairy: { type: String, required: true },
      role: { type: String, required: true },
    },
    options,
  ).index({ user: 1, dairy: 1 }, { unique: true }),
);
export const Session = mongoose.model(
  "Session",
  new Schema(
    {
      _id: String,
      user: String,
      dairy: String,
      device: String,
      admin: Boolean,
      authVersion: { type: Number, default: 0 },
      expires: { type: Date, expires: 0 },
    },
    options,
  ),
);
export const Device = mongoose.model(
  "Device",
  new Schema(
    { id: String, user: String, dairy: String, seen: Date, pending: Number },
    options,
  ).index({ dairy: 1, user: 1, id: 1 }, { unique: true }),
);
export const PasswordReset = mongoose.model(
  "PasswordReset",
  new Schema(
    {
      _id: String,
      tokenHash: { type: String, required: true, unique: true },
      expires: { type: Date, required: true, expires: 0 },
    },
    options,
  ),
);
const schema = new Schema(
  {
    dairy: { type: String, required: true },
    id: { type: String, required: true },
    kind: { type: String, required: true },
    seq: Number,
    unique: String,
    farmer: String,
    date: String,
    data: Schema.Types.Mixed,
    actor: String,
    device: String,
    received: String,
  },
  options,
);
schema.index({ dairy: 1, id: 1 }, { unique: true });
schema.index({ dairy: 1, seq: 1 }, { unique: true });
schema.index(
  { dairy: 1, kind: 1, unique: 1 },
  { unique: true, partialFilterExpression: { unique: { $type: "string" } } },
);
schema.index({ dairy: 1, farmer: 1, date: 1, kind: 1 });
schema.index({ dairy: 1, kind: 1, date: 1 });
export const RecordModel = mongoose.model("Entry", schema);
export const Receipt = mongoose.model(
  "MutationResult",
  new Schema(
    { dairy: String, key: String, hash: String, result: Schema.Types.Mixed },
    options,
  ).index({ dairy: 1, key: 1 }, { unique: true }),
);
export type Context = {
  user: string;
  dairy: string;
  device: string;
  role: string;
  authVersion?: number;
};
export class Fault extends Error {
  constructor(
    message: string,
    public status = 422,
    public code?: string,
    public retryAfter?: number,
  ) {
    super(message);
  }
}
export function check(ok: unknown, msg: string, status = 422): asserts ok {
  if (!ok) throw new Fault(msg, status);
}
export const now = () => new Date().toISOString();
export const hash = (s: string) => createHash("sha256").update(s).digest("hex");
export async function password(s: string) {
  return argon2.hash(s, {
    type: argon2.argon2id,
    memoryCost: 19456,
    timeCost: 2,
    parallelism: 1,
  });
}
export async function verify(s: string, h: string) {
  if (h.startsWith("$argon2id$")) {
    try {
      return await argon2.verify(h, s);
    } catch {
      return false;
    }
  }
  // Read legacy hashes only, then upgrade on successful authentication.
  if (!/^[a-f0-9]{32}:[a-f0-9]{128}$/.test(h)) return false;
  const [salt, hex] = h.split(":");
  return timingSafeEqual(
    (await crypt(s, salt, 64)) as Buffer,
    Buffer.from(hex, "hex"),
  );
}
function dataKey() {
  const key = process.env.DATA_KEY ?? "";
  check(/^[0-9a-f]{64}$/i.test(key), "Configure DATA_KEY", 503);
  return Buffer.from(key, "hex");
}
export function seal(value: unknown, aad: string) {
  const iv = randomBytes(12),
    cipher = createCipheriv("aes-256-gcm", dataKey(), iv);
  cipher.setAAD(Buffer.from(aad));
  const buf = Buffer.concat([
    cipher.update(JSON.stringify(value), "utf8"),
    cipher.final(),
  ]);
  return [iv, cipher.getAuthTag(), buf]
    .map((b) => b.toString("base64"))
    .join(".");
}
export function unseal(value: string, aad: string) {
  try {
    const [iv, tag, buf] = value
      .split(".")
      .map((s) => Buffer.from(s, "base64"));
    const cipher = createDecipheriv("aes-256-gcm", dataKey(), iv);
    cipher.setAAD(Buffer.from(aad));
    cipher.setAuthTag(tag);
    return JSON.parse(
      Buffer.concat([cipher.update(buf), cipher.final()]).toString(),
    );
  } catch {
    throw new Fault("Invalid encrypted data or installation key");
  }
}
export function validateProductionMongo(uri: string) {
  const params = [...new URLSearchParams(uri.split("?")[1] || "")].map(
    ([k, v]) => [k.toLowerCase(), v.toLowerCase()],
  );
  check(
    /^mongodb(?:\+srv)?:\/\//.test(uri) &&
      !params.some(
        ([k, v]) =>
          ((k === "tls" || k === "ssl") && v === "false") ||
          ([
            "tlsinsecure",
            "tlsallowinvalidcertificates",
            "tlsallowinvalidhostnames",
          ].includes(k) &&
            v === "true"),
      ),
    "Production requires verified MongoDB TLS",
    503,
  );
  check(
    uri.startsWith("mongodb+srv://") ||
      params.some(([k, v]) => k === "tls" && v === "true"),
    "Production requires MongoDB TLS",
    503,
  );
}
export async function connect(createIndexes = true) {
  dataKey();
  if (process.env.NODE_ENV === "production")
    validateProductionMongo(process.env.MONGO_URL || "");
  await mongoose.connect(
    process.env.MONGO_URL ||
      "mongodb://127.0.0.1:27019/dudhdairy?replicaSet=rs0",
    {
      serverSelectionTimeoutMS: 6000,
      autoIndex: createIndexes,
      autoCreate: createIndexes,
    },
  );
  const hello = await mongoose.connection.db!.admin().command({ hello: 1 });
  check(
    hello.setName || hello.msg === "isdbgrid",
    "MongoDB replica set required",
    503,
  );
  if (createIndexes)
    for (const model of Object.values(mongoose.models))
      await model.createIndexes();
}
export function transaction<T>(fn: (s: ClientSession) => Promise<T>) {
  return mongoose.connection.transaction(fn, {
    readConcern: { level: "snapshot" },
    writeConcern: { w: "majority" },
  });
}
export async function lock(c: Context, s: ClientSession) {
  const d = await Dairy.findOneAndUpdate(
    { _id: c.dairy },
    { $inc: { seq: 1 } },
    { session: s, returnDocument: "after" },
  );
  check(d, "Dairy unavailable", 404);
  if (d.status !== "approved")
    throw new Fault("Account approval required", 403, "DAIRY_BLOCKED");
  return d.settings as Settings;
}
export function publicEntry(r: any): Entry {
  const { id, kind, seq, actor, device, received } = r;
  const data = { ...r.data };
  delete data.encrypted;
  return { id, kind, seq, actor, device, received, data };
}
export async function write(
  c: Context,
  s: ClientSession,
  kind: string,
  data: Record<string, any>,
  opts: { id?: string; unique?: string; update?: boolean } = {},
) {
  const d = await Dairy.findOneAndUpdate(
    { _id: c.dairy },
    { $inc: { seq: 1 } },
    { session: s, returnDocument: "after" },
  );
  check(d, "Missing dairy");
  const row = {
    id: opts.id ?? randomUUID(),
    dairy: c.dairy,
    seq: d.seq,
    kind,
    data,
    actor: c.user,
    device: c.device,
    received: now(),
    unique: opts.unique,
    farmer: data.farmer,
    date: data.date ?? data.end,
  };
  if (opts.update)
    await RecordModel.replaceOne({ dairy: c.dairy, id: row.id, kind }, row, {
      session: s,
      upsert: true,
    });
  else await RecordModel.create([row], { session: s });
  return publicEntry(row);
}
export async function get(
  c: Context,
  s: ClientSession,
  kind: string,
  id: string,
) {
  const r = await RecordModel.findOne({ dairy: c.dairy, kind, id })
    .session(s)
    .lean();
  check(r, "Referenced record unavailable", 404);
  return publicEntry(r);
}
export async function history(c: Context, s: ClientSession, farmer: string) {
  return (
    await RecordModel.find({ dairy: c.dairy, farmer }).session(s).lean()
  ).map(publicEntry);
}
export async function once<T>(
  c: Context,
  key: string,
  body: unknown,
  fn: (s: ClientSession, settings: Settings) => Promise<T>,
) {
  const digest = hash(JSON.stringify(body));
  return transaction(async (s) => {
    const settings = await lock(c, s);
    const old = await Receipt.findOne({ dairy: c.dairy, key }).session(s);
    if (old) {
      check(old.hash === digest, "Idempotency key has different payload", 409);
      return old.result as T;
    }
    const result = await fn(s, settings);
    await Receipt.create([{ dairy: c.dairy, key, hash: digest, result }], {
      session: s,
    });
    return result;
  });
}
