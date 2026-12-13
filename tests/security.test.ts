import {
  startMockAPI,
  registerHTTPFixture,
  verifiedFixture,
} from "./auth-support";
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID, scryptSync } from "node:crypto";
import mongoose from "mongoose";
import {
  password,
  Dairy,
  verify,
  User,
  Session,
  PasswordReset,
  hash,
  seal,
  unseal,
  RecordModel,
  validateProductionMongo,
} from "../apps/api/src/db";
import {
  register,
  authenticate,
  issuePasswordReset,
  resetPassword,
  grant,
  addMember,
  identity,
  tokenOf,
} from "../apps/api/src/auth";
import { command } from "../apps/api/src/operations";

assert.match(
  process.env.MONGO_URL || "",
  /^mongodb:\/\/127\.0\.0\.1:27019\/dairysync_security/,
);
const origin = process.env.TEST_ORIGIN || "http://localhost:4100";
assert.match(origin, /^http:\/\/(localhost|127\.0\.0\.1):/);
const server = await startMockAPI();
after(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await mongoose.disconnect();
});
async function request(
  path: string,
  body?: unknown,
  cookie = "",
  identity?: any,
  headers = {},
) {
  return fetch(origin + path, {
    method: body === undefined ? "GET" : "POST",
    headers: {
      Origin: origin,
      "Content-Type": "application/json",
      Cookie: cookie,
      ...(identity
        ? {
            "X-Workspace": `${identity.user}/${identity.dairy}/${identity.device}`,
          }
        : {}),
      ...headers,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}
const credentials = () => ({
  email: `security-${randomUUID()}@example.test`,
  password: "Security-test-password-2026!",
  device: randomUUID(),
  name: "Security",
  village: "Synthetic",
});
test("production database rejects plaintext and certificate bypass options", () => {
  validateProductionMongo("mongodb+srv://cluster.example/app");
  validateProductionMongo("mongodb://db.example/app?tls=true");
  for (const uri of [
    "mongodb://localhost/app",
    "mongodb+srv://cluster.example/app?tls=false",
    "mongodb+srv://cluster.example/app?tls%49nsecure=true",
    "mongodb://db.example/app?tls=true&tlsAllowInvalidCertificates=true",
  ])
    assert.throws(() => validateProductionMongo(uri));
});

test("Argon2id hashes are salted, bounded and malformed hashes fail closed", async () => {
  const a = await password("correct horse battery"),
    b = await password("correct horse battery");
  assert.match(a, /^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
  assert.notEqual(a, b);
  assert.ok(await verify("correct horse battery", a));
  assert.equal(await verify("wrong password", a), false);
  assert.equal(await verify("anything", "bad:bad"), false);
});
test("legacy hashes upgrade after authentication", async () => {
  const a = credentials(),
    c = await register(a),
    salt = "ab".repeat(16);
  await User.updateOne(
    { _id: c.user },
    { hash: `${salt}:${scryptSync(a.password, salt, 64).toString("hex")}` },
  );
  await authenticate({
    email: a.email,
    password: a.password,
    device: a.device,
  });
  assert.match((await User.findById(c.user))!.hash, /^\$argon2id\$/);
});
test("production rejects demo logins and existing demo sessions", async () => {
  const a = credentials(),
    c = await register(a, true),
    token = "cd".repeat(32);
  await Session.create({
    _id: hash(token),
    user: c.user,
    dairy: c.dairy,
    device: c.device,
    expires: new Date(Date.now() + 60000),
  });
  assert.equal(
    tokenOf({ headers: { cookie: `other-dd_session=${token}` } } as any),
    "",
  );
  const prior = process.env.NODE_ENV;
  try {
    process.env.NODE_ENV = "production";
    await assert.rejects(
      authenticate({ email: a.email, password: a.password, device: a.device }),
      { status: 403 },
    );
    await assert.rejects(
      identity({
        headers: { cookie: `dd_session=${token}` },
        header: () => `${c.user}/${c.dairy}/${c.device}`,
      } as any),
      { status: 403 },
    );
  } finally {
    process.env.NODE_ENV = prior;
  }
});
test("command replay rechecks role and tenant boundaries", async () => {
  const a = await register(credentials()),
    b = await register(credentials());
  await Dairy.updateMany(
    { _id: { $in: [a.dairy, b.dairy] } },
    { $set: { status: "approved" } },
  );
  const body = {
    key: randomUUID(),
    action: {
      type: "farmer",
      value: {
        code: "SEC",
        name: "<img src=x onerror=alert(1)>",
        village: "Test",
        phone: "",
        milkTypes: ["Cow"],
        active: true,
        bank: "123456789012",
        upi: "test@bank",
      },
    },
  };
  const row = await command(a, body);
  assert.ok(!JSON.stringify(row).includes("123456789012"));
  assert.ok(!JSON.stringify(row).includes("test@bank"));
  await assert.rejects(command({ ...a, role: "operator" }, body), {
    status: 403,
  });
  await assert.rejects(command({ ...a, role: "accountant" }, body), {
    status: 403,
  });
  await assert.rejects(
    command(b, {
      key: randomUUID(),
      action: {
        type: "charge",
        farmer: row.id,
        kind: "advance",
        date: "2026-12-13",
        amount: 100,
        note: "test",
      },
    }),
    { status: 404 },
  );
  const stored = await RecordModel.findOne({ dairy: a.dairy, id: row.id });
  assert.ok(!JSON.stringify(stored).includes("123456789012"));
});
test("encrypted data rejects tampering and cross-tenant decryption", () => {
  const value = seal({ bank: "synthetic" }, "tenant-a");
  assert.deepEqual(unseal(value, "tenant-a"), { bank: "synthetic" });
  assert.throws(() => unseal(value, "tenant-b"));
  assert.throws(() => unseal(value.slice(0, -4) + "AAAA", "tenant-a"));
});
test("recovery stores only hash, expires, is single use, and revokes sessions", async () => {
  const a = credentials(),
    c = await register(a);
  const token = await issuePasswordReset(a.email);
  assert.equal((await PasswordReset.findById(c.user))!.tokenHash, hash(token));
  assert.ok(
    !JSON.stringify(await PasswordReset.findById(c.user)).includes(token),
  );
  await Session.create({
    _id: hash(randomUUID()),
    user: c.user,
    dairy: c.dairy,
    expires: new Date(Date.now() + 60000),
  });
  await resetPassword({ token, password: "Replacement-password-2026!" });
  assert.equal(await Session.countDocuments({ user: c.user }), 0);
  assert.equal((await User.findById(c.user))!.authVersion, 1);
  await assert.rejects(
    resetPassword({ token, password: "Replacement-password-2026!" }),
    { status: 400 },
  );
  await assert.rejects(
    authenticate({ email: a.email, password: a.password, device: a.device }),
    { status: 401 },
  );
  const next = await issuePasswordReset(a.email);
  await PasswordReset.updateOne({ _id: c.user }, { expires: new Date(0) });
  await assert.rejects(resetPassword({ token: next, password: a.password }), {
    status: 400,
  });
});
test("production cookies are secure; concurrent reset and stale login cannot restore a session", async () => {
  const a = credentials(),
    c = await register(a);
  await verifiedFixture(c.user);
  const prior = process.env.NODE_ENV;
  let rawToken = "",
    options: any;
  try {
    process.env.NODE_ENV = "production";
    await grant(
      { headers: {} } as any,
      {
        cookie: (_name: string, token: string, opts: unknown) => {
          rawToken = token;
          options = opts;
        },
      } as any,
      c,
    );
    assert.equal(options.secure, true);
    assert.equal(options.httpOnly, true);
    assert.equal(options.sameSite, "strict");
  } finally {
    process.env.NODE_ENV = prior;
  }
  assert.ok(await Session.findById(hash(rawToken)));
  assert.equal(await Session.findById(rawToken), null);
  const token = await issuePasswordReset(a.email);
  const results = await Promise.allSettled([
    resetPassword({ token, password: a.password }),
    resetPassword({ token, password: a.password }),
  ]);
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
  await assert.rejects(grant({ headers: {} } as any, {} as any, c), {
    status: 401,
  });
});
test("HTTP headers, validation, CSRF, expiry and authorization", async (t) => {
  const a = credentials(),
    registered = await registerHTTPFixture(origin, a);
  assert.equal(registered.status, 200);
  const cookie = registered.headers.get("set-cookie")!.split(";")[0],
    identity = await registered.json();
  assert.match(registered.headers.get("set-cookie")!, /HttpOnly/);
  assert.match(registered.headers.get("set-cookie")!, /SameSite=Strict/i);
  await t.test(
    "operator cannot call owner APIs and sensitive requests are limited",
    async () => {
      const op = credentials();
      await addMember(identity, {
        email: op.email,
        password: op.password,
        role: "operator",
      });
      await verifiedFixture((await User.findOne({ email: op.email }))!.id);
      const login = await request("/api/auth/login", {
        email: op.email,
        password: op.password,
        device: op.device,
      });
      assert.equal(login.status, 200);
      const opCookie = login.headers.get("set-cookie")!.split(";")[0],
        opIdentity = await login.json();
      assert.equal(
        (await request("/api/backup", undefined, opCookie, opIdentity)).status,
        403,
      );
      for (const path of ["/api/restore", "/api/members"])
        assert.equal(
          (await request(path, {}, opCookie, opIdentity)).status,
          403,
        );
      for (let i = 0; i < 10; i++)
        assert.equal(
          (await request("/api/backup", undefined, cookie, identity)).status,
          200,
        );
      assert.equal(
        (await request("/api/backup", undefined, cookie, identity)).status,
        429,
      );
    },
  );
  await t.test("security headers and sensitive files", async () => {
    const home = await request("/");
    for (const header of [
      "content-security-policy",
      "strict-transport-security",
      "x-content-type-options",
      "x-frame-options",
      "referrer-policy",
      "permissions-policy",
    ])
      assert.ok(home.headers.get(header), header);
    for (const path of [
      "/.env",
      "/.git/config",
      "/backup.sql",
      "/assets/app.js.map",
    ])
      assert.equal((await request(path)).status, 404);
  });
  await t.test(
    "unknown auth fields, NoSQL and forged origin denied",
    async () => {
      assert.equal(
        (
          await request("/api/auth/register", {
            ...credentials(),
            role: "owner",
          })
        ).status,
        422,
      );
      assert.equal(
        (
          await request("/api/auth/login", {
            email: { $ne: null },
            password: a.password,
            device: a.device,
          })
        ).status,
        422,
      );
      assert.equal(
        (
          await request("/api/command", {}, cookie, identity, {
            Origin: "https://attacker.example",
          })
        ).status,
        403,
      );
      const response = await request(
        "/api/changes",
        undefined,
        cookie,
        identity,
        { Origin: "https://attacker.example" },
      );
      assert.equal(response.headers.get("access-control-allow-origin"), null);
    },
  );
  await t.test("malformed and oversized JSON return safe errors", async () => {
    const response = await fetch(origin + "/api/auth/login", {
      method: "POST",
      headers: { Origin: origin, "Content-Type": "application/json" },
      body: '{"password":"SECRET_MARKER",',
    });
    assert.equal(response.status, 400);
    assert.ok(!(await response.text()).includes("SECRET_MARKER"));
    assert.equal(
      (await request("/api/auth/login", { padding: "a".repeat(17000) })).status,
      413,
    );
  });
  await t.test(
    "sessions expire and cannot select another workspace",
    async () => {
      assert.equal(
        (
          await request("/api/changes", undefined, cookie, {
            ...identity,
            dairy: randomUUID(),
          })
        ).status,
        401,
      );
      await Session.updateOne(
        { _id: hash(cookie.split("=")[1]) },
        { expires: new Date(0) },
      );
      assert.equal(
        (await request("/api/changes", undefined, cookie, identity)).status,
        401,
      );
    },
  );
  await t.test("every private endpoint rejects missing sessions", async () => {
    for (const path of ["/changes", "/devices", "/backup"])
      assert.equal((await request("/api" + path)).status, 401);
    for (const path of ["/command", "/sync", "/members", "/restore"])
      assert.equal((await request("/api" + path, {})).status, 401);
  });
});
test("account brute-force limit returns 429 and cannot be bypassed by forwarded IP", async () => {
  const a = credentials();
  for (let i = 0; i < 10; i++) {
    const r = await request("/api/auth/login", {
      email: a.email,
      password: a.password,
      device: a.device,
    });
    assert.equal(r.status, 401);
  }
  const r = await request(
    "/api/auth/login",
    { email: a.email, password: a.password, device: a.device },
    "",
    undefined,
    { "X-Forwarded-For": "198.51.100.99" },
  );
  assert.equal(r.status, 429);
  assert.ok(r.headers.get("retry-after"));
});
