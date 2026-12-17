import { startMockAPI, registerHTTPFixture, otpInbox } from "./auth-support";
import mongoose from "mongoose";
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
const origin = process.env.TEST_ORIGIN || "http://localhost:4100";
type Client = { cookie: string; identity: any };
async function call(
  path: string,
  client?: Client,
  body?: unknown,
  requestOrigin = origin,
) {
  const response = await fetch(origin + "/api" + path, {
    method: body === undefined ? "GET" : "POST",
    headers: {
      Origin: requestOrigin,
      "Content-Type": "application/json",
      ...(client
        ? {
            Cookie: client.cookie,
            "X-Workspace":
              client.identity.user +
              "/" +
              client.identity.dairy +
              "/" +
              client.identity.device,
          }
        : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { response, body: await response.json() };
}
const server = await startMockAPI();
after(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await mongoose.disconnect();
});
async function create(name: string) {
  const response = await registerHTTPFixture(origin, {
    email: name + "-" + randomUUID() + "@example.test",
    password: "Synthetic-http-2026!",
    device: randomUUID(),
    name: "HTTP " + name,
    village: "Synthetic",
  });
  return {
    cookie: response.headers.get("set-cookie")!.split(";")[0],
    identity: await response.json(),
  };
}

test("HTTP sessions, CSRF and tenant-scoped projections", async (t) => {
  const a = await create("A"),
    b = await create("B");
  const farmer = await call("/command", a, {
    key: randomUUID(),
    action: {
      type: "farmer",
      value: {
        code: "PRIVATE",
        name: "Tenant A private farmer",
        village: "A",
        phone: "",
        milkTypes: ["Cow"],
        active: true,
      },
    },
  });
  assert.equal(farmer.response.status, 200);
  await t.test("B cannot see A farmer in cursor pull", async () => {
    const result = await call("/changes?cursor=0", b);
    assert.equal(result.response.status, 200);
    assert.ok(!JSON.stringify(result.body).includes("Tenant A private farmer"));
  });
  await t.test("B cannot charge A farmer", async () => {
    const r = await call("/command", b, {
      key: randomUUID(),
      action: {
        type: "charge",
        kind: "advance",
        farmer: farmer.body.id,
        date: "2026-12-06",
        amount: 100,
        note: "cross tenant",
      },
    });
    assert.equal(r.response.status, 404);
  });
  await t.test("cross-origin mutations denied", async () => {
    const r = await call("/command", a, {}, "https://untrusted.example");
    assert.equal(r.response.status, 403);
  });
  await t.test("missing authentication denied", async () =>
    assert.equal((await call("/backup")).response.status, 401),
  );
  await t.test("different tab workspace denied", async () => {
    const r = await call("/changes?cursor=0", {
      cookie: a.cookie,
      identity: b.identity,
    });
    assert.equal(r.response.status, 401);
  });
  await t.test("NoSQL object input rejected", async () => {
    const r = await call("/auth/login", undefined, {
      email: { $ne: null },
      password: "Synthetic-http-2026!",
      device: randomUUID(),
    });
    assert.equal(r.response.status, 422);
  });
  await t.test("logout invalidates server session", async () => {
    assert.equal((await call("/auth/logout", a, {})).response.status, 200);
    assert.equal((await call("/changes?cursor=0", a)).response.status, 401);
  });
});

test("verification endpoints restrict challenges and recovery endpoints limit accounts", async () => {
  const credentials = {
    email: `pending-http-${randomUUID()}@example.test`,
    password: "HTTP-email-password-2026!",
    device: randomUUID(),
    name: "Pending",
    village: "Synthetic",
  };
  const registration = await call("/auth/register", undefined, credentials);
  assert.equal(registration.response.status, 202);
  assert.equal(registration.response.headers.get("set-cookie"), null);
  assert.equal(registration.body.code, "EMAIL_VERIFICATION_REQUIRED");
  const challenge = registration.body.verificationChallenge;
  const protectedResponse = await call("/changes", {
    cookie: `dd_session=${challenge}`,
    identity: { user: "fake", dairy: "fake", device: credentials.device },
  });
  assert.equal(protectedResponse.response.status, 401);
  const resend = await call("/auth/resend-otp", undefined, {
    verificationChallenge: challenge,
  });
  assert.equal(resend.response.status, 429);
  assert.equal(resend.body.code, "OTP_RESEND_COOLDOWN");
  assert.ok(resend.response.headers.get("retry-after"));
  const wrong = await call("/auth/verify-email", undefined, {
    verificationChallenge: challenge,
    otp: otpInbox.get(credentials.email) === "000000" ? "000001" : "000000",
  });
  assert.equal(wrong.response.status, 400);
  assert.equal(wrong.body.code, "INVALID_OTP");
  const verified = await call("/auth/verify-email", undefined, {
    verificationChallenge: challenge,
    otp: otpInbox.get(credentials.email),
  });
  assert.equal(verified.response.status, 200);
  assert.ok(verified.response.headers.get("set-cookie"));
  const email = `absent-forgot-${randomUUID()}@example.test`;
  for (let i = 0; i < 5; i++)
    assert.equal(
      (await call("/auth/forgot-password", undefined, { email })).response
        .status,
      200,
    );
  const limited = await call("/auth/forgot-password", undefined, { email });
  assert.equal(limited.response.status, 429);
  assert.equal(limited.body.code, "RATE_LIMIT_EXCEEDED");
});

test("native origin receives bearer session and retains workspace isolation", async () => {
  const email = randomUUID() + "@example.test";
  const password = "Integration-test-2026!";
  const device = randomUUID();
  const verified = await registerHTTPFixture(origin, {
    email, password, device, name: "Mobile dairy", village: "Synthetic",
  });
  const appOrigin = "capacitor://localhost";
  const preflight = await fetch(origin + "/api/auth/login", {
    method: "OPTIONS",
    headers: { Origin: appOrigin, "Access-Control-Request-Method": "POST",
      "Access-Control-Request-Headers": "content-type,authorization,x-workspace" },
  });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get("access-control-allow-origin"), appOrigin);
  const login = await call("/auth/login", undefined, { email, password, device }, appOrigin);
  assert.equal(login.response.status, 200);
  assert.equal(login.response.headers.get("set-cookie"), null);
  const token = login.response.headers.get("x-dairysync-session");
  assert.match(token ?? "", /^[a-f0-9]{64}$/);
  const identity = login.body;
  const workspace = [identity.user, identity.dairy, device].join("/");
  const headers = { Origin: appOrigin, Authorization: "Bearer " + token, "X-Workspace": workspace };
  const changes = () => fetch(origin + "/api/changes", { headers });
  assert.equal((await changes()).status, 200);
  assert.equal((await fetch(origin + "/api/changes", { headers: { ...headers, "X-Workspace": randomUUID() } })).status, 401);
  assert.equal((await fetch(origin + "/api/changes", { headers: { ...headers, Origin: "https://example.test" } })).status, 401);
  assert.equal((await fetch(origin + "/api/changes", { headers: { ...headers, Cookie: verified.headers.get("set-cookie")!.split(";")[0] } })).status, 403);
  assert.equal((await fetch(origin + "/api/auth/logout", { method: "POST",
    headers: { ...headers, "Content-Type": "application/json" }, body: "{}" })).status, 200);
  assert.equal((await changes()).status, 401);
});
