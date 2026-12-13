import { startMockAPI, otpInbox } from "./auth-support";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import { randomUUID } from "node:crypto";
import { provision, migrateApprovals } from "../apps/api/src/admin-cli";
import { Dairy, AdminEvent, RecordModel } from "../apps/api/src/db";
const server = await startMockAPI();
after(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await mongoose.disconnect();
});
const origin = "http://localhost:4100";
async function call(path: string, cookie = "", body?: unknown, workspace = "") {
  const response = await fetch(origin + "/api/" + path, {
    method: body ? "POST" : "GET",
    headers: {
      Origin: origin,
      Cookie: cookie,
      "X-Workspace": workspace,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
  return {
    status: response.status,
    data: await response.json(),
    cookie: response.headers.get("set-cookie")?.split(";")[0] ?? "",
  };
}
async function signup() {
  const email = randomUUID() + "@example.test",
    password = randomUUID(),
    device = randomUUID();
  const request = await call("auth/register", "", {
    email,
    password,
    device,
    name: "Hillside",
    village: "Forest",
  });
  const verified = await call("auth/verify-email", "", {
    verificationChallenge: request.data.verificationChallenge,
    otp: otpInbox.get(email),
  });
  assert.equal(verified.data.status, "pending");
  const { user, dairy } = verified.data;
  return {
    email,
    password,
    device,
    user,
    dairy,
    cookie: verified.cookie,
    workspace: [user, dairy, device].join("/"),
  };
}
test("platform access, transitions, audit and stale sessions", async () => {
  const a = await signup(),
    b = await signup();
  const email = randomUUID() + "@example.test",
    password = randomUUID();
  await provision(email, password);
  await provision(email, randomUUID());
  await assert.rejects(provision(a.email, password));
  assert.equal((await call("admin/dashboard")).status, 401);
  assert.equal((await call("admin/dashboard", a.cookie)).status, 403);
  assert.equal(
    (await call("admin/login", "", { email: a.email, password: a.password }))
      .status,
    401,
  );
  const admin = (await call("admin/login", "", { email, password })).cookie;
  assert.ok(admin);
  assert.equal((await call("changes", admin)).status, 403);
  const read = () => call("devices", a.cookie, undefined, a.workspace);
  for (const route of [
    "changes",
    "devices",
    "backup",
    "members",
    "restore",
    "command",
    "sync",
  ]) {
    const r = await call(
      route,
      a.cookie,
      ["changes", "devices", "backup"].includes(route) ? undefined : {},
      a.workspace,
    );
    assert.equal(r.data.code, "DAIRY_BLOCKED", route);
  }
  const detail = async (id: string) =>
    (await call("admin/dairies/" + id, admin)).data;
  const version = (await detail(a.dairy)).changedAt;
  const change = (id: string, action: string, v: string, reason?: string) =>
    call("admin/dairies/" + id + "/" + action, admin, { version: v, reason });
  const pair = await Promise.all([
    change(a.dairy, "approve", version),
    change(a.dairy, "approve", version),
  ]);
  assert.deepEqual(pair.map((r) => r.status).sort(), [200, 409]);
  assert.equal(
    await AdminEvent.countDocuments({ dairy: a.dairy, action: "approve" }),
    1,
  );
  assert.equal((await read()).status, 200);
  const operator = {
    email: randomUUID() + "@example.test",
    password: randomUUID(),
    role: "operator",
  };
  assert.equal(
    (await call("members", a.cookie, operator, a.workspace)).status,
    200,
  );
  const device = randomUUID();
  const login = await call("auth/login", "", {
    email: operator.email,
    password: operator.password,
    device,
  });
  const op = await call("auth/verify-email", "", {
    verificationChallenge: login.data.verificationChallenge,
    otp: otpInbox.get(operator.email),
  });
  assert.equal(op.data.role, "operator");
  const operatorRead = () =>
    call(
      "devices",
      op.cookie,
      undefined,
      [op.data.user, a.dairy, device].join("/"),
    );
  assert.equal((await operatorRead()).status, 200);
  const approved = await detail(a.dairy);
  assert.deepEqual(Object.keys(approved.settings).sort(), ["name", "village"]);
  assert.equal(
    (await change(a.dairy, "suspend", approved.changedAt, "Review requested"))
      .status,
    200,
  );
  assert.equal((await read()).status, 403);
  assert.equal((await operatorRead()).status, 403);
  assert.equal(
    (await call("account/status", a.cookie, undefined, a.workspace)).data
      .status,
    "suspended",
  );
  assert.equal(
    (await change(a.dairy, "reactivate", (await detail(a.dairy)).changedAt))
      .status,
    200,
  );
  assert.equal((await read()).status, 200);
  assert.equal((await operatorRead()).status, 200);
  assert.equal(
    (await change(a.dairy, "suspend", approved.changedAt, "Old decision"))
      .status,
    409,
  );
  const other = await detail(b.dairy);
  assert.equal((await change(b.dairy, "reject", other.changedAt)).status, 422);
  assert.equal(
    (await change(b.dairy, "reject", other.changedAt, "Duplicate registration"))
      .status,
    200,
  );
  assert.equal(
    (await call("devices", b.cookie, undefined, b.workspace)).status,
    403,
  );
  assert.equal(
    (await call("admin/dairies?q=" + encodeURIComponent(a.email), admin)).data
      .total,
    1,
  );
  assert.equal(
    (await call("admin/audit?dairy=" + a.dairy, admin)).data.total,
    4,
  );
  await call("auth/logout", admin, {});
  assert.equal((await call("admin/dashboard", admin)).status, 401);
});
test("legacy dry run, ambiguous review and repeat migration", async () => {
  const a = await signup(),
    b = await signup(),
    pending = await signup();
  await Dairy.updateMany(
    { _id: { $in: [a.dairy, b.dairy] } },
    { $unset: { status: 1, registeredAt: 1 } },
  );
  await RecordModel.create({
    id: randomUUID(),
    dairy: a.dairy,
    kind: "farmer",
    seq: 50,
    received: new Date(Date.now() - 1000).toISOString(),
  });
  const cutoff = new Date();
  const dry = await migrateApprovals(cutoff);
  assert.equal(dry.eligible, 1);
  assert.ok(dry.review.includes(b.dairy));
  assert.equal((await Dairy.findById(a.dairy))?.status, undefined);
  assert.equal((await migrateApprovals(cutoff, true)).updated, 1);
  assert.equal((await migrateApprovals(cutoff, true)).updated, 0);
  assert.equal((await Dairy.findById(pending.dairy))?.status, "pending");
  assert.equal((await Dairy.findById(a.dairy))?.status, "approved");
});
test("administrator credential changes require proof and revoke sessions",async()=>{
 const email=randomUUID()+"@example.test",password=randomUUID(),newEmail=randomUUID()+"@example.test";
 await provision(email,password);
 const admin=(await call("admin/login","",{email,password})).cookie;
 assert.equal((await call("admin/credentials/update",admin,{currentPassword:"wrong",newPassword:randomUUID()})).status,403);
 const challenge=await call("admin/credentials/email-challenge",admin,{currentPassword:password,email:newEmail});
 assert.equal(challenge.status,200);
 const code=otpInbox.get(newEmail);
 assert.equal((await call("admin/credentials/update",admin,{currentPassword:password,challenge:challenge.data.challenge,code:code==="000000"?"111111":"000000"})).status,400);
 const replacement=randomUUID();
 assert.equal((await call("admin/credentials/update",admin,{currentPassword:password,newPassword:replacement,challenge:challenge.data.challenge,code})).status,200);
 assert.equal((await call("admin/dashboard",admin)).status,401);
 assert.equal((await call("admin/login","",{email,password})).status,401);
 assert.equal((await call("admin/login","",{email:newEmail,password:replacement})).status,200);
});
