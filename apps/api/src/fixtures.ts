import { randomUUID, createHash } from "node:crypto";
import {
  activeChart,
  chartSchema,
  day,
  price,
  settlementPreview,
  type Entry,
} from "@dudhdairy/domain";
import { command, ingest } from "./operations";
import {
  history,
  transaction,
  type Context,
  RecordModel,
  publicEntry,
} from "./db";
function stable(input: string) {
  const h = createHash("sha256").update(input).digest("hex");
  return (
    h.slice(0, 8) +
    "-" +
    h.slice(8, 12) +
    "-4" +
    h.slice(13, 16) +
    "-8" +
    h.slice(17, 20) +
    "-" +
    h.slice(20, 32)
  );
}
export async function fixtures(c: Context, today = day(new Date())) {
  let counter = 0;
  const key = () => stable(c.dairy + ":" + ++counter);
  const run = (action: unknown) => command(c, { key: key(), action });
  const farmers: Entry[] = [];
  for (const [index, [name, village]] of [
    ["Asha Patil", "Khed"],
    ["Ganesh Shinde", "Pimpalgaon"],
    ["Meera Jadhav", "Khed"],
    ["Ravi More", "Wadgaon"],
    ["Sunita Pawar", "Khed"],
    ["Vijay Kale", "Shirur"],
  ].entries())
    farmers.push(
      await run({
        type: "farmer",
        value: {
          name,
          village,
          code: "F00" + (index + 1),
          phone: "",
          active: true,
          milkTypes: ["Cow", "Buffalo"],
        },
      }),
    );
  const charts: Entry[] = [];
  for (const milkType of ["Cow", "Buffalo"]) {
    const d = await run({
      type: "draft",
      value: {
        name: milkType + " · v1",
        milkType,
        unit: "L",
        effective: "2020-01-01T00:00:00.000Z",
        pricing: {
          mode: "FORMULA",
          base: milkType === "Cow" ? 1800 : 2600,
          fatCoefficient: 300,
          snfCoefficient: 75,
        },
      },
    });
    charts.push(await run({ type: "publish", draft: d.id, revision: d.seq }));
  }
  const prior = new Date(Date.parse(today + "T04:00:00Z") - 86400000)
    .toISOString()
    .slice(0, 10);
  async function deliver(f: Entry, dt: string, i: number) {
    const milkType = i % 3 ? "Cow" : "Buffalo",
      at = dt + "T00:00:00.000Z",
      chart = activeChart(charts, milkType, at)!;
    const reading = {
      quantity: [12500, 8500, 15250, 10000, 7450, 11900][i % 6],
      unit: "L" as const,
      fat: i % 3 ? 410 : 650,
      snf: 850,
      method: "measured" as const,
      clr: null,
    };
    const delivery = {
      ...reading,
      ...price(chartSchema.parse(chart.data), reading),
      farmer: f.id,
      chart: chart.id,
      milkType: milkType as "Cow" | "Buffalo",
      date: dt,
      shift: i % 2 ? ("Morning" as const) : ("Evening" as const),
      at,
      policy: "litre-v1" as const,
    };
    const k = key();
    await ingest(c, { key: k, version: 1, delivery });
    return { delivery, key: k };
  }
  const old = await deliver(farmers[0], prior, 0);
  await run({
    type: "correct",
    original: old.key,
    replacement: old.delivery,
    billingDate: prior,
    reason: "Synthetic analyzer recheck",
  });
  for (const kind of ["advance", "feed"])
    await run({
      type: "charge",
      kind,
      farmer: farmers[0].id,
      date: prior,
      amount: 5000,
      note: "Synthetic " + kind,
    });
  const rows = await transaction((s) => history(c, s, farmers[0].id));
  const p = settlementPreview(rows, farmers[0].id, prior, prior, 100);
  const bill = await run({
    type: "finalize",
    farmer: farmers[0].id,
    start: prior,
    end: prior,
    acknowledge: true,
    expected: JSON.stringify(p),
  });
  await run({
    type: "pay",
    settlement: bill.id,
    date: prior,
    reference: "SYNTHETIC-PART-01",
    amount: 10000,
  });
  for (let i = 0; i < farmers.length; i++) await deliver(farmers[i], today, i);
  const next = await run({
    type: "draft",
    value: {
      ...charts[0].data,
      name: "Cow · v2",
      effective: "2099-01-01T00:00:00.000Z",
      pricing: { mode: "MATRIX", cells: [{ fat: 410, snf: 850, rate: 3750 }] },
    },
  });
  await run({ type: "publish", draft: next.id, revision: next.seq });
}
export async function previewRows(c: Context) {
  return (
    await RecordModel.find({ dairy: c.dairy, kind: "milk" })
      .sort({ seq: -1 })
      .limit(6)
      .lean()
  ).map(publicEntry);
}
export const demoDevice = () => randomUUID();
