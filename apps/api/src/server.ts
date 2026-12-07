import express from "express";
import helmet from "helmet";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import mongoose from "mongoose";
import { fileURLToPath } from "node:url";
import { mutationSchema } from "@dairysync/domain";
import {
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
  register,
  authenticate,
  grant,
  identity,
  addMember,
  tokenOf,
  cookie,
} from "./auth";
import { command, ingest } from "./operations";
import { backup, restore } from "./backup";
const app = express();
if(process.env.NODE_ENV==="production"){
 check(!!process.env.MONGO_URL,"Production requires MONGO_URL",503);
 check(!!process.env.APP_ORIGIN?.startsWith("https://"),"Production requires an HTTPS APP_ORIGIN",503);
}
if(process.env.TRUST_PROXY_HOPS){
 const hops=Number(process.env.TRUST_PROXY_HOPS);
 check(Number.isInteger(hops)&&hops>=0&&hops<=5,"Invalid TRUST_PROXY_HOPS",503);
 app.set("trust proxy",hops);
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
          path: req.path,
          status: res.statusCode,
          durationMs: Math.round(performance.now() - started),
        }),
      );
  });
  next();
});
app.use(helmet());
app.use(express.json({ limit: "8mb" }));
app.use("/api", (_req, res, next) => {
  res.setHeader("Cache-Control", "no-store");
  next();
});
app.use("/api", (req, _res, next) => {
  if (!["GET", "HEAD", "OPTIONS"].includes(req.method)) {
    check(
      req.header("Origin") ===
        (process.env.APP_ORIGIN || "http://localhost:5173"),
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
app.use(
  "/api/auth",
  rateLimit({
    windowMs: 900000,
    limit: 30,
    standardHeaders: "draft-8",
    legacyHeaders: false,
  }),
);
app.post("/api/auth/register", async (req, res) =>
  res.status(201).json(await grant(req, res, await register(req.body))),
);
app.post("/api/auth/login", async (req, res) =>
  res.json(await grant(req, res, await authenticate(req.body))),
);
app.post("/api/auth/logout", async (req, res) => {
  await Session.deleteOne({ _id: hash(tokenOf(req)) });
  res.clearCookie(cookie, { path: "/" }).json({ signedOut: true });
});
app.use("/api", async (req, res, next) => {
  res.locals.context = await identity(req);
  next();
});
app.get("/api/changes", async (req, res) => {
  const cursor = z.coerce
    .number()
    .int()
    .min(0)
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
      if (e instanceof Fault)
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
if(process.env.API_ONLY!=="true")app.use(express.static(webRoot, { index: false }));
app.get("/{*path}", (req, res) => {
  if (req.path.startsWith("/api/")) {
    res.status(404).json({ error: "Endpoint unavailable" });
    return;
  }
  if(process.env.API_ONLY==="true"){res.status(404).json({error:"API service"});return}
  res.sendFile(webRoot + "index.html");
});
app.use(
  (
    err: any,
    _req: express.Request,
    res: express.Response,
    _next: express.NextFunction,
  ) => {
    const status =
      err instanceof Fault
        ? err.status
        : err instanceof z.ZodError
          ? 422
          : err.code === 11000
            ? 409
            : 500;
    if (status === 500)
      console.error(JSON.stringify({ event: "api_failure", name: err.name }));
    res.status(status).json({
      error:
        status === 500
          ? "Request failed. Retry safely."
          : err instanceof z.ZodError
            ? "Invalid input. Check fields and precision."
            : err.code === 11000
              ? "A record with this identifier already exists."
              : err.message,
    });
  },
);
await connect();
const server=app.listen(
  Number(process.env.PORT || 4100),
  process.env.BIND_HOST || (process.env.NODE_ENV==="production"?"0.0.0.0":"127.0.0.1"),
  () => console.log("DairySync API listening"),
);
function shutdown(){
 server.close(()=>{void mongoose.disconnect().then(()=>process.exit(0))});
 setTimeout(()=>process.exit(1),10000).unref();
}
process.on("SIGTERM",shutdown);
process.on("SIGINT",shutdown);
