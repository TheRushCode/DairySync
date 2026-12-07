import { z } from "zod";
import type { ClientSession } from "mongoose";
import {
  activeChart,
  chartSchema,
  day,
  deliverySchema,
  farmerSchema,
  id,
  journal,
  mutationSchema,
  paid,
  paise,
  price,
  settlementPreview,
  settingsSchema,
  short,
  date,
  type Posting,
  type Delivery,
  type Settings,
  type Mutation,
} from "@dairysync/domain";
import {
  check,
  Device,
  Dairy,
  Fault,
  get,
  history,
  now,
  once,
  publicEntry,
  RecordModel,
  seal,
  unseal,
  write,
  type Context,
} from "./db";
export const can = (c: Context, ...roles: string[]) =>
  check(roles.includes(c.role), "Permission denied", 403);
async function post(
  c: Context,
  s: ClientSession,
  source: string,
  farmer: string,
  date: string,
  type: Posting,
  amount: number,
  reverse = false,
) {
  await write(
    c,
    s,
    "journal",
    {
      source,
      farmer,
      date,
      type,
      amount,
      lines: journal(type, amount, reverse),
    },
    { unique: source },
  );
}
async function verifyDelivery(
  c: Context,
  s: ClientSession,
  d: Delivery,
  settings: Settings,
) {
  const f = await get(c, s, "farmer", d.farmer);
  check(
    f.data.active && f.data.milkTypes.includes(d.milkType),
    "Farmer inactive or milk type unavailable",
  );
  const rows = (
    await RecordModel.find({
      dairy: c.dairy,
      kind: "chart",
      "data.milkType": d.milkType,
    })
      .session(s)
      .lean()
  ).map(publicEntry);
  const chart = activeChart(rows, d.milkType, d.at);
  check(chart?.id === d.chart, "Rate version needs review");
  check(
    d.method === "measured" || settings.derivedSnf,
    "Derived SNF is disabled",
  );
  const result = price(chartSchema.parse(chart.data), d);
  check(
    d.rate === result.rate && d.amount === result.amount,
    "Calculation mismatch",
  );
}
async function saveMilk(
  c: Context,
  s: ClientSession,
  key: string,
  d: Delivery,
  billingDate = d.date,
) {
  const r = await write(c, s, "milk", { ...d, billingDate }, { id: key });
  await post(c, s, r.id, d.farmer, billingDate, "milk", d.amount);
  return r;
}
async function closed(
  c: Context,
  s: ClientSession,
  farmer: string,
  dt: string,
) {
  return !!(await RecordModel.exists({
    dairy: c.dairy,
    kind: "settlement",
    farmer,
    "data.start": { $lte: dt },
    "data.end": { $gte: dt },
  }).session(s));
}
export async function ingest(c: Context, m: Mutation) {
  can(c, "operator", "owner");
  return once(c, m.key, m, async (s, settings) => {
    let issue = "";
    try {
      await verifyDelivery(c, s, m.delivery, settings);
      check(
        !(await closed(c, s, m.delivery.farmer, m.delivery.date)),
        "Period finalized. Allocate to an open adjustment date.",
      );
      check(
        day(m.delivery.at, settings.timezone) === m.delivery.date &&
          Date.parse(m.delivery.at) <= Date.now() + 300000,
        "Device date or clock requires review",
      );
    } catch (e) {
      if (
        !(
          e instanceof Fault ||
          e instanceof z.ZodError ||
          (e instanceof Error && e.constructor === Error)
        )
      )
        throw e;
      issue = e instanceof Error ? e.message : "Invalid reading";
    }
    if (issue) {
      await write(
        c,
        s,
        "review",
        {
          mutation: m,
          farmer: m.delivery.farmer,
          date: m.delivery.date,
          issue,
          state: "open",
        },
        { id: "review-" + m.key },
      );
      return { key: m.key, state: "needs review", message: issue };
    }
    await saveMilk(c, s, m.key, m.delivery);
    return { key: m.key, state: "acknowledged" };
  });
}
const action = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("farmer"),
    id: id.optional(),
    revision: z.number().int().optional(),
    value: farmerSchema,
  }),
  z.object({
    type: z.literal("settings"),
    revision: z.number().int(),
    value: settingsSchema,
  }),
  z.object({
    type: z.literal("draft"),
    id: id.optional(),
    revision: z.number().int().optional(),
    value: chartSchema,
  }),
  z.object({
    type: z.literal("publish"),
    draft: id,
    revision: z.number().int(),
  }),
  z.object({
    type: z.literal("charge"),
    kind: z.enum(["advance", "feed", "openingAdvance", "openingPayable"]),
    farmer: id,
    date,
    amount: paise,
    note: short,
  }),
  z.object({
    type: z.literal("finalize"),
    farmer: id,
    start: date,
    end: date,
    acknowledge: z.boolean(),
    expected: z.string().max(100000),
  }),
  z.object({
    type: z.literal("pay"),
    settlement: id,
    amount: paise,
    date,
    reference: short,
  }),
  z.object({
    type: z.literal("correct"),
    original: id,
    replacement: deliverySchema,
    reason: short,
    billingDate: date,
  }),
  z.object({
    type: z.literal("resolve"),
    review: id,
    decision: z.enum(["dismiss", "post"]),
    reason: short,
    billingDate: date,
  }),
]);
export const commandSchema = z.object({ key: z.uuid(), action }).strict();
export async function command(c: Context, raw: unknown) {
  const { key, action: a } = commandSchema.parse(raw);
  return once(c, key, a, async (s, settings) => {
    if (a.type === "farmer" || a.type === "draft" || a.type === "settings") {
      can(c, "owner");
      const kind = a.type,
        recordId = kind === "settings" ? "settings" : a.id;
      const old = recordId
        ? await RecordModel.findOne({
            dairy: c.dairy,
            id: recordId,
            kind,
          }).session(s)
        : null;
      if (recordId)
        check(
          old && old.seq === a.revision,
          "Record changed. Refresh before editing.",
          409,
        );
      if (kind === "settings") {
        await Dairy.updateOne(
          { _id: c.dairy },
          { settings: a.value },
          { session: s },
        );
        return write(c, s, kind, a.value, { id: recordId, update: true });
      }
      if (kind === "draft") {
        check(!old?.data.published, "Published draft is locked");
        return write(c, s, kind, a.value, { id: recordId, update: !!old });
      }
      const { upi, bank, ...fields } = a.value;
      const data: any = { ...fields };
      if (upi !== undefined || bank !== undefined) {
        const previous = old?.data.encrypted
          ? unseal(old.data.encrypted, c.dairy)
          : {};
        const details = {
          upi: upi ?? previous.upi,
          bank: bank ?? previous.bank,
        };
        data.encrypted = seal(details, c.dairy);
        data.bankMask = details.bank ? "•••• " + details.bank.slice(-4) : "";
        data.hasUpi = !!details.upi;
      } else if (old)
        Object.assign(data, {
          encrypted: old.data.encrypted,
          bankMask: old.data.bankMask,
          hasUpi: old.data.hasUpi,
        });
      return write(c, s, "farmer", data, {
        id: recordId,
        unique: fields.code,
        update: !!old,
      });
    }
    if (a.type === "publish") {
      can(c, "owner");
      const d = await get(c, s, "draft", a.draft);
      check(
        !d.data.published && d.seq === a.revision,
        "Draft changed or published",
      );
      const chart = chartSchema.parse(d.data);
      const last = await RecordModel.findOne({
        dairy: c.dairy,
        kind: "chart",
        "data.milkType": chart.milkType,
      })
        .sort({ "data.effective": -1 })
        .session(s);
      if (last)
        check(
          chart.effective > last.data.effective &&
            Date.parse(chart.effective) >= Date.now(),
          "Next version must start in the future",
        );
      const r = await write(c, s, "chart", chart, {
        unique: chart.milkType + "-" + chart.effective,
      });
      await write(
        c,
        s,
        "draft",
        { ...chart, published: r.id },
        { id: d.id, update: true },
      );
      return r;
    }
    can(c, "owner", "accountant");
    if (a.type === "charge") {
      await get(c, s, "farmer", a.farmer);
      check(
        !(await closed(c, s, a.farmer, a.date)),
        "Choose an open posting date",
      );
      const r = await write(c, s, a.kind, {
        farmer: a.farmer,
        date: a.date,
        amount: a.amount,
        note: a.note,
      });
      await post(c, s, r.id, a.farmer, a.date, a.kind, a.amount);
      return r;
    }
    if (a.type === "finalize") {
      await get(c, s, "farmer", a.farmer);
      const rows = await history(c, s, a.farmer);
      const p = settlementPreview(
        rows,
        a.farmer,
        a.start,
        a.end,
        settings.recoveryPercent,
      );
      check(
        p.sources.length && JSON.stringify(p) === a.expected,
        "Preview changed or no unallocated earnings",
        409,
      );
      check(
        !rows.some(
          (r) =>
            r.kind === "settlement" &&
            r.data.start <= a.end &&
            r.data.end >= a.start,
        ),
        "Overlapping finalization",
        409,
      );
      check(
        !(await RecordModel.exists({
          dairy: c.dairy,
          kind: "review",
          "data.state": "open",
        }).session(s)),
        "Resolve sync reviews before finalizing",
        409,
      );
      const devices = await Device.find({ dairy: c.dairy }).session(s);
      check(
        !devices.some((d) => (d.pending ?? 0) > 0),
        "A counter reports pending work",
        409,
      );
      const stale = devices
        .filter((d) => !d.seen || d.seen.getTime() < Date.now() - 10 * 60000)
        .map((d) => d.id);
      check(
        !stale.length || a.acknowledge,
        "Stale counter acknowledgement required",
        409,
      );
      const r = await write(c, s, "settlement", {
        ...p,
        farmerName: (await get(c, s, "farmer", a.farmer)).data.name,
        stale,
        acknowledged: a.acknowledge,
      });
      for (const alloc of p.allocations)
        await post(
          c,
          s,
          r.id + "-" + alloc.source,
          a.farmer,
          a.end,
          alloc.type,
          alloc.amount,
        );
      return r;
    }
    if (a.type === "pay") {
      const bill = await get(c, s, "settlement", a.settlement);
      const rows = await history(c, s, bill.data.farmer);
      check(
        a.amount <= bill.data.net - paid(rows, bill.id),
        "Payment exceeds unpaid amount",
        409,
      );
      check(a.date >= bill.data.end, "Payment predates period end");
      const r = await write(
        c,
        s,
        "payment",
        {
          farmer: bill.data.farmer,
          settlement: a.settlement,
          amount: a.amount,
          date: a.date,
          reference: a.reference,
        },
        { unique: a.reference.trim().toLowerCase() },
      );
      await post(c, s, r.id, bill.data.farmer, a.date, "payment", a.amount);
      return r;
    }
    if (a.type === "correct") {
      const original = await get(c, s, "milk", a.original);
      const d = a.replacement;
      check(
        original.data.farmer === d.farmer,
        "Use same farmer for replacement",
      );
      await verifyDelivery(c, s, d, settings);
      check(
        !(await closed(c, s, d.farmer, a.billingDate)),
        "Select open adjustment date",
      );
      const billed = await RecordModel.exists({
        dairy: c.dairy,
        kind: "settlement",
        "data.sources": original.id,
      }).session(s);
      const r = await write(
        c,
        s,
        "correction",
        {
          original: original.id,
          replacement: key,
          farmer: d.farmer,
          reason: a.reason,
          date: a.billingDate,
        },
        { unique: original.id },
      );
      if (billed) {
        const adj = await write(c, s, "billedReversal", {
          original: original.id,
          amount: original.data.amount,
          farmer: d.farmer,
          date: a.billingDate,
        });
        await post(
          c,
          s,
          adj.id,
          d.farmer,
          a.billingDate,
          "billedReversal",
          original.data.amount,
        );
      } else
        await post(
          c,
          s,
          r.id,
          d.farmer,
          a.billingDate,
          "milk",
          original.data.amount,
          true,
        );
      return saveMilk(c, s, key, d, a.billingDate);
    }
    const review = await get(c, s, "review", a.review);
    check(review.data.state === "open", "Review already resolved");
    if (a.decision === "post") {
      const m = mutationSchema.parse(review.data.mutation);
      await verifyDelivery(c, s, m.delivery, settings);
      check(
        !(await closed(c, s, m.delivery.farmer, a.billingDate)),
        "Select an open adjustment date",
      );
      await saveMilk(c, s, m.key, m.delivery, a.billingDate);
    }
    return write(
      c,
      s,
      "review",
      {
        ...review.data,
        state: a.decision,
        reason: a.reason,
        billingDate: a.billingDate,
        resolved: now(),
      },
      { id: review.id, update: true },
    );
  });
}
