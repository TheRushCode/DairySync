import { test } from "node:test";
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
async function create(name: string) {
  const { response, body } = await call("/auth/register", undefined, {
    email: name + "-" + randomUUID() + "@example.test",
    password: "Synthetic-http-2026!",
    device: randomUUID(),
    name: "HTTP " + name,
    village: "Synthetic",
  });
  assert.equal(response.status, 201);
  return {
    cookie: response.headers.get("set-cookie")!.split(";")[0],
    identity: body,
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
