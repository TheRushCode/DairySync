import mongoose, { Schema } from "mongoose";
import { rateLimit, type Store } from "express-rate-limit";
import { hash } from "./db";

const Counter = mongoose.model(
  "RateCounter",
  new Schema({
    _id: String,
    hits: { type: Number, default: 0 },
    expires: { type: Date, expires: 0 },
  }),
);
// Shared fixed windows survive process restarts and multiple API instances.
class MongoStore implements Store {
  windowMs = 60000;
  constructor(public prefix: string) {}
  init(options: { windowMs: number }) {
    this.windowMs = options.windowMs;
  }
  id(key: string) {
    return `${this.prefix}:${hash(key)}:${Math.floor(Date.now() / this.windowMs)}`;
  }
  async increment(key: string) {
    const resetTime = new Date(
      (Math.floor(Date.now() / this.windowMs) + 1) * this.windowMs,
    );
    const row = await Counter.findOneAndUpdate(
      { _id: this.id(key) },
      {
        $inc: { hits: 1 },
        $setOnInsert: { expires: resetTime },
      },
      { upsert: true, returnDocument: "after" },
    );
    return { totalHits: row!.hits, resetTime };
  }
  async decrement(key: string) {
    await Counter.updateOne({ _id: this.id(key) }, { $inc: { hits: -1 } });
  }
  async resetKey(key: string) {
    await Counter.deleteOne({ _id: this.id(key) });
  }
}
export function limiter(
  name: string,
  limit: number,
  windowMs: number,
  perUser = false,
) {
  return rateLimit({
    windowMs,
    limit,
    store: new MongoStore(name),
    standardHeaders: "draft-8",
    legacyHeaders: false,
    ...(perUser
      ? { keyGenerator: (_req, res) => res.locals.context.user as string }
      : {}),
    message: {
      code: "RATE_LIMIT_EXCEEDED",
      error: "Too many requests. Try again later.",
    },
  });
}
export const accountLimiter = rateLimit({
  windowMs: 900000,
  limit: 10,
  store: new MongoStore("login-account"),
  standardHeaders: "draft-8",
  legacyHeaders: false,
  keyGenerator: (req) =>
    typeof req.body?.email === "string"
      ? hash(req.body.email.trim().toLowerCase().slice(0, 180))
      : "invalid",
  message: {
    code: "RATE_LIMIT_EXCEEDED",
    error: "Too many requests. Try again later.",
  },
});
export const forgotAccountLimiter = rateLimit({
  windowMs: 3600000,
  limit: 5,
  store: new MongoStore("forgot-account"),
  standardHeaders: "draft-8",
  legacyHeaders: false,
  keyGenerator: (req) =>
    typeof req.body?.email === "string"
      ? hash(req.body.email.trim().toLowerCase().slice(0, 180))
      : "invalid",
  message: {
    code: "RATE_LIMIT_EXCEEDED",
    error: "Too many requests. Try again later.",
  },
});
