import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import mongoose from "mongoose";
import {
  connect,
  Dairy,
  RecordModel,
  publicEntry,
  Device,
  type Context,
} from "../apps/api/src/db";
import { register } from "../apps/api/src/auth";
import { command, ingest } from "../apps/api/src/operations";
import { backup, restore } from "../apps/api/src/backup";
import {
  price,
  chartSchema,
  day,
  settlementPreview,
  paid,
  balance,
  type Entry,
} from "@dairysync/domain";
await connect();
after(() => mongoose.disconnect());
const suffix = randomUUID();
let a: Context, b: Context, farmer: Entry, chart: Entry;
const run = (c: Context, action: unknown, key = randomUUID()) =>
  command(c, { key, action });
const rows = async () =>
  (await RecordModel.find({ dairy: a.dairy }).sort({ seq: 1 }).lean()).map(
    publicEntry,
  );
const today = day(new Date());
test("financial and isolation workflow against a replica set", async (t) => {
  a = await register({
    email: "a-" + suffix + "@example.test",
    password: "Integration-test-2026!",
    device: randomUUID(),
    name: "Integration A",
    village: "Synthetic",
  });
  b = await register({
    email: "b-" + suffix + "@example.test",
    password: "Integration-test-2026!",
    device: randomUUID(),
    name: "Integration B",
    village: "Synthetic",
  });
  await Dairy.updateMany(
    { _id: { $in: [a.dairy, b.dairy] } },
    { $set: { status: "approved" } },
  );
  farmer = await run(a, {
    type: "farmer",
    value: {
      code: "F1",
      name: "Synthetic Farmer",
      village: "Test",
      phone: "",
      active: true,
      milkTypes: ["Cow", "Buffalo"],
    },
  });
  const draft = await run(a, {
    type: "draft",
    value: {
      name: "Test",
      milkType: "Cow",
      unit: "L",
      effective: "2020-01-01T00:00:00.000Z",
      pricing: {
        mode: "FORMULA",
        base: 3000,
        fatCoefficient: 0,
        snfCoefficient: 0,
      },
    },
  });
  chart = await run(a, {
    type: "publish",
    draft: draft.id,
    revision: draft.seq,
  });
  const reading = {
    quantity: 10000,
    unit: "L" as const,
    fat: 400,
    snf: 850,
    clr: null,
    method: "measured" as const,
  };
  const delivery = {
    ...reading,
    ...price(chartSchema.parse(chart.data), reading),
    farmer: farmer.id,
    chart: chart.id,
    milkType: "Cow" as const,
    shift: "Morning" as const,
    date: today,
    at: new Date().toISOString(),
    policy: "litre-v1" as const,
  };
  const mutation = { key: randomUUID(), version: 1 as const, delivery };
  await t.test("concurrent duplicate retries post exactly once", async () => {
    const result = await Promise.all([
      ingest(a, mutation),
      ingest(a, mutation),
    ]);
    assert.equal(result[0].state, "acknowledged");
    assert.equal(
      await RecordModel.countDocuments({ dairy: a.dairy, kind: "milk" }),
      1,
    );
    assert.equal(
      await RecordModel.countDocuments({ dairy: a.dairy, kind: "journal" }),
      1,
    );
  });
  await t.test("same key different payload rejected", () =>
    assert.rejects(
      () =>
        ingest(a, { ...mutation, delivery: { ...delivery, quantity: 10001 } }),
      /different payload/,
    ),
  );
  await t.test(
    "cross-tenant references rejected and retained for review",
    async () => {
      const result = await ingest(b, { ...mutation, key: randomUUID() });
      assert.equal(result.state, "needs review");
      assert.equal(
        await RecordModel.countDocuments({ dairy: b.dairy, kind: "milk" }),
        0,
      );
    },
  );
  await t.test("operator cannot publish or charge", () =>
    assert.rejects(
      () =>
        run(
          { ...a, role: "operator" },
          {
            type: "charge",
            kind: "advance",
            farmer: farmer.id,
            date: today,
            amount: 1000,
            note: "test",
          },
        ),
      /Permission/,
    ),
  );
  await t.test("separate legitimate deliveries are accepted", async () => {
    await ingest(a, { ...mutation, key: randomUUID() });
    assert.equal(
      await RecordModel.countDocuments({ dairy: a.dairy, kind: "milk" }),
      2,
    );
  });
  await run(a, {
    type: "charge",
    kind: "advance",
    farmer: farmer.id,
    date: today,
    amount: 10000,
    note: "Synthetic advance",
  });
  await run(a, {
    type: "charge",
    kind: "feed",
    farmer: farmer.id,
    date: today,
    amount: 5000,
    note: "Synthetic feed",
  });
  const p = settlementPreview(await rows(), farmer.id, today, today, 100);
  assert.equal(p.gross, 60000);
  assert.equal(p.net, 45000);
  let bill: Entry;
  await t.test(
    "known pending and stale counters block finalization",
    async () => {
      await Device.create({
        dairy: a.dairy,
        user: a.user,
        id: a.device,
        pending: 1,
        seen: new Date(),
      });
      const action = {
        type: "finalize",
        farmer: farmer.id,
        start: today,
        end: today,
        acknowledge: false,
        expected: JSON.stringify(p),
      };
      await assert.rejects(() => run(a, action), /pending work/);
      await Device.updateOne(
        { dairy: a.dairy, id: a.device },
        { pending: 0, seen: new Date(0) },
      );
      await assert.rejects(() => run(a, action), /Stale counter/);
      await Device.updateOne(
        { dairy: a.dairy, id: a.device },
        { seen: new Date() },
      );
    },
  );
  await t.test("concurrent finalization permits one allocation", async () => {
    const action = {
      type: "finalize",
      farmer: farmer.id,
      start: today,
      end: today,
      acknowledge: false,
      expected: JSON.stringify(p),
    };
    const results = await Promise.allSettled([run(a, action), run(a, action)]);
    assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
    bill = (
      results.find(
        (r) => r.status === "fulfilled",
      ) as PromiseFulfilledResult<Entry>
    ).value;
  });
  await t.test(
    "payment retry and partial payment preserve balance",
    async () => {
      const key = randomUUID(),
        action = {
          type: "pay",
          settlement: bill.id,
          amount: 12000,
          date: today,
          reference: "REF-" + suffix,
        };
      await run(a, action, key);
      await run(a, action, key);
      assert.equal(paid(await rows(), bill.id), 12000);
      assert.equal(-balance(await rows(), farmer.id, "payable"), 33000);
      await assert.rejects(
        () => run(a, { ...action, reference: "too-much", amount: 100000 }),
        /exceeds/,
      );
    },
  );
  await t.test("late offline collection needs review", async () =>
    assert.equal(
      (await ingest(a, { ...mutation, key: randomUUID() })).state,
      "needs review",
    ),
  );
  await t.test("all journals remain balanced", async () => {
    for (const r of await rows())
      if (r.kind === "journal")
        assert.equal(
          r.data.lines.reduce((s: number, l: any) => s + l.debit - l.credit, 0),
          0,
        );
  });
  await t.test(
    "encrypted backup preview and idempotent restore round trip",
    async () => {
      const data = await backup(a);
      assert.equal(data.version, 1);
      assert.ok(!JSON.stringify(data).includes("Synthetic Farmer"));
      await assert.rejects(
        () => restore(b, { backup: data, commit: false }),
        /another dairy/,
      );
      const preview = await restore(a, { backup: data, commit: false });
      assert.equal(preview.missing, 0);
      await assert.rejects(
        () =>
          restore(a, {
            backup: { ...data, payload: "AAAA" + data.payload.slice(4) },
            commit: false,
          }),
        /Invalid encrypted/,
      );
      await RecordModel.deleteOne({
        dairy: a.dairy,
        id: mutation.key,
        kind: "milk",
      });
      assert.equal(
        (await restore(a, { backup: data, commit: false })).missing,
        1,
      );
      await restore(a, { backup: data, commit: true });
      assert.equal(
        await RecordModel.countDocuments({ dairy: a.dairy, kind: "milk" }),
        2,
      );
    },
  );
  await Device.deleteMany({ dairy: a.dairy });
});
