import express from "express";
import { mailer } from "./email/service";

import { adminRouter, accountStatus, requireApproval } from "./approval";
import helmet from "helmet";
import { limiter, accountLimiter } from "./limits";
import { z } from "zod";
import mongoose from "mongoose";
import { fileURLToPath } from "node:url";
import { mutationSchema } from "@dairysync/domain";
import {
  Dairy,
  connect,
  check,
  Fault,
  RecordModel,
  publicEntry,
  Device,
  Session,
  hash,
  transaction,
  lock,
} from "./db";
import {
  grant,
  identity,
  addMember,
  tokenOf,
  cookie,
  resetPassword,
  registrationFlow,
  loginFlow,
  checkedContext,
  forgotPassword,
} from "./auth";
import { verifyEmail, resendOTP } from "./email-verification";
import { validateEmailEnvironment } from "./email/config";
import { forgotAccountLimiter } from "./limits";
import { command, ingest } from "./operations";
import { backup, restore } from "./backup";
import { nativeCors, isNativeRequest } from "./native-session";
const app = express();
const trustedOrigin = process.env.APP_ORIGIN || "http://localhost:5173";
const parsedOrigin = new URL(trustedOrigin);
check(
  parsedOrigin.origin === trustedOrigin &&
    !parsedOrigin.username &&
    !parsedOrigin.password,
  "APP_ORIGIN must be an exact origin",
  503,
);
if (process.env.NODE_ENV === "production") {
  check(!!process.env.MONGO_URL, "Production requires MONGO_URL", 503);
  check(
    !!process.env.APP_ORIGIN?.startsWith("https://"),
    "Production requires an HTTPS APP_ORIGIN",
    503,
  );
}
if (process.env.TRUST_PROXY_HOPS) {
  const hops = Number(process.env.TRUST_PROXY_HOPS);
  check(
    Number.isInteger(hops) && hops >= 0 && hops <= 5,
    "Invalid TRUST_PROXY_HOPS",
    503,
  );
  app.set("trust proxy", hops);
}
app.disable("x-powered-by");
app.use((req, res, next) => {
  const started = performance.now();
  res.on("finish", () => {
    if (req.path.startsWith("/api/"))
      console.log(
        JSON.stringify({
          event: "api_request",
          method: req.method,
          path: req.route?.path || "unmatched",
          status: res.statusCode,
          durationMs: Math.round(performance.now() - started),
        }),
      );
  });
  next();
});
app.use(helmet());
app.use((_req, res, next) => {
  res.setHeader(
    "Permissions-Policy",
    "camera=(), microphone=(), geolocation=(), payment=(), usb=(), serial=(self)",
  );
  next();
});
app.use("/api", (_req, res, next) => {
  res.setHeader("Cache-Control", "no-store");
  next();
});
app.use("/api", nativeCors);
app.use("/api", (req, _res, next) => {
  if (!["GET", "HEAD", "OPTIONS"].includes(req.method)) {
    check(
      req.header("Origin") === trustedOrigin || isNativeRequest(req),
      "Untrusted request origin",
      403,
    );
    check(req.is("application/json"), "JSON required", 415);
  }
  next();
});
app.get("/api/health", (_req, res) =>
  res
    .status(mongoose.connection.readyState === 1 ? 200 : 503)
    .json({ ready: mongoose.connection.readyState === 1 }),
);
app.use("/api", limiter("api-ip", 600, 60000));
app.use(
  "/api/auth",
  limiter("auth-ip", 30, 900000),
  express.json({ limit: "16kb", inflate: false }),
);
app.post("/api/auth/register", accountLimiter, async (req, res) =>
  res.status(202).json(await registrationFlow(req.body)),
);
app.post("/api/auth/login", accountLimiter, async (req, res) => {
  const result = await loginFlow(req.body);
  if ("code" in result) {
    res.status(202).json(result);
    return;
  }
  res.json(await grant(req, res, result));
});
app.post("/api/auth/verify-email", async (req, res) => {
  const identity = await grant(
    req,
    res,
    await checkedContext(await verifyEmail(req.body)),
  );
  res.json(identity);
  if (identity.role === "owner" && identity.status === "pending") {
    void Dairy.findOne({ _id: identity.dairy, status: "pending" })
      .select("ownerEmail")
      .then((account) =>
        account?.ownerEmail
          ? mailer.sendStatus(account.ownerEmail, "pending")
          : undefined,
      )
      .catch(() => console.warn("Registration email delivery failed"));
  }
});
app.post("/api/auth/resend-otp", async (req, res) =>
  res.json(await resendOTP(req.body)),
);
app.post("/api/auth/forgot-password", forgotAccountLimiter, async (req, res) =>
  res.json(await forgotPassword(req.body)),
);
app.post("/api/auth/reset-password", async (req, res) => {
  const result = await resetPassword(req.body);
  res.clearCookie(cookie, { path: "/" }).json(result);
});
app.post("/api/auth/logout", async (req, res) => {
  await Session.deleteOne({ _id: hash(tokenOf(req)) });
  res.clearCookie(cookie, { path: "/" }).json({ signedOut: true });
});
app.use("/api/admin", adminRouter);
app.use("/api", async (req, res, next) => {
  res.locals.context = await identity(req);
  next();
});
app.use("/api", limiter("user-api", 300, 60000, true));
app.get("/api/account/status", accountStatus);
app.use("/api", requireApproval);
app.use(
  ["/api/backup", "/api/restore", "/api/members"],
  limiter("sensitive-user", 10, 900000, true),
);
app.use(
  "/api/restore",
  (_req, res, next) => {
    check(res.locals.context.role === "owner", "Owner access required", 403);
    next();
  },
  express.json({ limit: "8mb", inflate: false }),
);
app.use("/api", express.json({ limit: "256kb", inflate: false }));
app.get("/api/changes", async (req, res) => {
  const cursor = z.coerce
    .number()
    .int()
    .min(0)
    .max(Number.MAX_SAFE_INTEGER)
    .parse(req.query.cursor ?? 0);
  const rows = await RecordModel.find({
    dairy: res.locals.context.dairy,
    seq: { $gt: cursor },
  })
    .sort({ seq: 1 })
    .limit(200)
    .lean();
  res.json({
    rows: rows.map(publicEntry),
    cursor: rows.at(-1)?.seq ?? cursor,
    more: rows.length === 200,
  });
});
app.post("/api/sync", async (req, res) => {
  const input = z
    .object({
      pending: z.number().int().min(0).max(100000),
      mutations: z.array(mutationSchema).max(50),
    })
    .strict()
    .parse(req.body);
  const c = res.locals.context;
  await transaction(async (s) => {
    await lock(c, s);
    await Device.updateOne(
      { dairy: c.dairy, user: c.user, id: c.device },
      { $set: { pending: input.pending, seen: new Date() } },
      { session: s },
    );
  });
  const outcomes = [];
  for (const mutation of input.mutations) {
    try {
      outcomes.push(await ingest(c, mutation));
    } catch (e) {
      if (e instanceof Fault && e.code !== "DAIRY_BLOCKED")
        outcomes.push({
          key: mutation.key,
          state: "needs review",
          message: e.message,
        });
      else throw e;
    }
  }
  res.json({ outcomes });
});
app.post("/api/command", async (req, res) =>
  res.json(await command(res.locals.context, req.body)),
);
app.get("/api/devices", async (_req, res) =>
  res.json(
    await Device.find({ dairy: res.locals.context.dairy })
      .select("-_id -user")
      .lean(),
  ),
);
app.post("/api/members", async (req, res) =>
  res.json(await addMember(res.locals.context, req.body)),
);
app.get("/api/backup", async (_req, res) =>
  res.json(await backup(res.locals.context)),
);
app.post("/api/restore", async (req, res) =>
  res.json(await restore(res.locals.context, req.body)),
);
const webRoot = fileURLToPath(new URL("../../web/dist/", import.meta.url));
app.use((req, res, next) => {
  if (/(?:^|\/)\.|\.(?:map|pem|key|log|bak|sql)$/i.test(req.path)) {
    res.status(404).json({ error: "Not found" });
    return;
  }
  next();
});
if (process.env.API_ONLY !== "true")
  app.use(express.static(webRoot, { index: false }));
app.get("/{*path}", (req, res) => {
  if (req.path.startsWith("/api/")) {
    res.status(404).json({ error: "Endpoint unavailable" });
    return;
  }
  if (process.env.API_ONLY === "true") {
    res.status(404).json({ error: "API service" });
    return;
  }
  res.sendFile(webRoot + "index.html");
});
app.use(
  (
    err: any,
    _req: express.Request,
    res: express.Response,
    _next: express.NextFunction,
  ) => {
    const parserStatus = [
      "entity.too.large",
      "entity.parse.failed",
      "encoding.unsupported",
    ].includes(err.type)
      ? err.type === "entity.too.large"
        ? 413
        : err.type === "encoding.unsupported"
          ? 415
          : 400
      : undefined;
    const status =
      parserStatus ??
      (err instanceof Fault
        ? err.status
        : err instanceof z.ZodError
          ? 422
          : err.code === 11000
            ? 409
            : 500);
    if (status === 500)
      console.error(JSON.stringify({ event: "api_failure", name: err.name }));
    if (err instanceof Fault && err.retryAfter)
      res.setHeader("Retry-After", String(err.retryAfter));
    res.status(status).json({
      ...(err instanceof Fault && err.code
        ? {
            code: err.code,
            ...(err.retryAfter ? { retryAfter: err.retryAfter } : {}),
          }
        : {}),
      error: parserStatus
        ? "Invalid request body"
        : status === 500
          ? "Request failed. Retry safely."
          : err instanceof z.ZodError
            ? "Invalid input. Check fields and precision."
            : err.code === 11000
              ? "A record with this identifier already exists."
              : err.message,
    });
  },
);
export async function startServer() {
  try {
    validateEmailEnvironment();
    await connect();
  } catch {
    console.error(
      JSON.stringify({
        event: "startup_failure",
        message: "Database or security configuration unavailable",
      }),
    );
    process.exit(1);
  }
  const server = app.listen(
    Number(process.env.PORT || 4100),
    process.env.BIND_HOST ||
      (process.env.NODE_ENV === "production" ? "0.0.0.0" : "127.0.0.1"),
    () => console.log("DairySync API listening"),
  );
  function shutdown() {
    server.close(() => {
      void mongoose.disconnect().then(() => process.exit(0));
    });
    setTimeout(() => process.exit(1), 10000).unref();
  }
  process.on("SIGTERM", shutdown);
  process.on("SIGINT", shutdown);
  return server;
}
export { app };
if (
  process.argv[1] &&
  fileURLToPath(import.meta.url).toLowerCase() ===
    (await import("node:path")).resolve(process.argv[1]).toLowerCase()
)
  await startServer();
