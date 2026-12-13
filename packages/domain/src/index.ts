import { z } from "zod";

export const milk = z.enum(["Cow", "Buffalo"]);
export const shift = z.enum(["Morning", "Evening"]);
export const role = z.enum(["owner", "operator", "accountant"]);
export const language = z.enum(["en", "mr", "hi"]);
export const id = z
  .string()
  .min(1)
  .max(100)
  .regex(/^[\w-]+$/);
export const date = z.iso.date();
export const stamp = z.iso.datetime();
export const short = z.string().trim().min(1).max(100);
export const paise = z.number().int().min(1).max(100_000_000);
export const settingsSchema = z
  .object({
    name: short,
    village: short,
    contact: z.string().max(60),
    timezone: z.string().refine((v) => {
      try {
        new Intl.DateTimeFormat("en", { timeZone: v });
        return true;
      } catch {
        return false;
      }
    }),
    language,
    unit: z.literal("L"),
    shift,
    cycle: z.union([z.literal(10), z.literal(15)]),
    recoveryPercent: z.number().int().min(0).max(100),
    derivedSnf: z.boolean(),
    warnLitres: z.number().int().min(1).max(1000),
    receiptFooter: z.string().max(120),
  })
  .strict();
export type Settings = z.infer<typeof settingsSchema>;
export const defaults: Settings = {
  name: "Village dairy",
  village: "Village",
  contact: "",
  timezone: "Asia/Kolkata",
  language: "en",
  unit: "L",
  shift: "Morning",
  cycle: 10,
  recoveryPercent: 100,
  derivedSnf: false,
  warnLitres: 50,
  receiptFooter: "",
};
export const farmerSchema = z
  .object({
    code: short.regex(/^[A-Za-z0-9-]{1,16}$/).transform((s) => s.toUpperCase()),
    name: short,
    village: short,
    phone: z.string().regex(/^[+\d ()-]{0,18}$/),
    milkTypes: z.array(milk).min(1).max(2),
    active: z.boolean(),
    upi: z.string().max(100).optional(),
    bank: z.string().max(100).optional(),
  })
  .strict();
const cell = z
  .object({
    fat: z.number().int().min(1).max(2000),
    snf: z.number().int().min(1).max(2000),
    rate: paise,
  })
  .strict();
const coeff = z.number().int().min(0).max(10000);
export const chartSchema = z
  .object({
    name: short,
    milkType: milk,
    unit: z.literal("L"),
    effective: stamp,
    pricing: z.discriminatedUnion("mode", [
      z
        .object({
          mode: z.literal("FORMULA"),
          base: coeff,
          fatCoefficient: coeff,
          snfCoefficient: coeff,
        })
        .strict(),
      z
        .object({
          mode: z.literal("MATRIX"),
          cells: z.array(cell).min(1).max(2000),
        })
        .strict(),
    ]),
  })
  .strict()
  .superRefine((v, c) => {
    if (
      v.pricing.mode === "MATRIX" &&
      new Set(v.pricing.cells.map((x) => x.fat + ":" + x.snf)).size !==
        v.pricing.cells.length
    )
      c.addIssue({ code: "custom", message: "Duplicate matrix cell" });
  });
export type Chart = z.infer<typeof chartSchema>;
export const measured = z.number().int().min(1).max(2000);
export const readingSchema = z
  .object({
    quantity: z.number().int().min(1).max(1_000_000),
    unit: z.literal("L"),
    fat: measured,
    snf: measured,
    clr: z.number().int().min(1).max(5000).nullable(),
    method: z.enum(["measured", "clr-v1"]),
  })
  .strict();
export type Reading = z.infer<typeof readingSchema>;
export const deliverySchema = readingSchema
  .extend({
    farmer: id,
    chart: id,
    milkType: milk,
    shift,
    date,
    at: stamp,
    rate: paise,
    amount: paise,
    policy: z.literal("litre-v1"),
  })
  .strict();
export type Delivery = z.infer<typeof deliverySchema>;
export const mutationSchema = z
  .object({ key: z.uuid(), version: z.literal(1), delivery: deliverySchema })
  .strict();
export type Mutation = z.infer<typeof mutationSchema>;
export function requireThat(
  condition: unknown,
  message: string,
): asserts condition {
  if (!condition) throw new Error(message);
}
export function scaled(raw: string, digits: number) {
  requireThat(
    new RegExp("^\\d{1,7}(?:\\.\\d{1," + digits + "})?$").test(raw),
    "Check decimal precision",
  );
  const [whole, fraction = ""] = raw.split(".");
  return Number(whole) * 10 ** digits + Number(fraction.padEnd(digits, "0"));
}
export function round(n: number, d: number) {
  requireThat(
    Number.isSafeInteger(n) && n >= 0 && Number.isSafeInteger(d) && d > 0,
    "Amount outside supported range",
  );
  return Math.floor((n + Math.floor(d / 2)) / d);
}
export function derive(clr: number, fat: number) {
  return round(25 * clr + 21 * fat + 3600, 100);
}
export function price(chart: Chart, input: Reading) {
  readingSchema.parse({
    quantity: input.quantity,
    unit: input.unit,
    fat: input.fat,
    snf: input.snf,
    clr: input.clr,
    method: input.method,
  });
  requireThat(input.unit === chart.unit, "Rate unit mismatch");
  requireThat(
    input.method === "measured"
      ? input.clr === null
      : input.clr !== null && derive(input.clr, input.fat) === input.snf,
    "Check SNF method",
  );
  const config = chart.pricing;
  const rate =
    config.mode === "FORMULA"
      ? config.base +
        round(
          config.fatCoefficient * input.fat + config.snfCoefficient * input.snf,
          100,
        )
      : config.cells.find((c) => c.fat === input.fat && c.snf === input.snf)
          ?.rate;
  requireThat(rate && rate > 0, "No published rate for these readings");
  const amount = round(rate * input.quantity, 1000);
  paise.parse(amount);
  return { rate, amount };
}
export type Entry = {
  id: string;
  kind: string;
  seq: number;
  data: Record<string, any>;
  actor: string;
  device: string;
  received: string;
};
export function activeChart(rows: Entry[], type: string, at: string) {
  return rows
    .filter(
      (r) =>
        r.kind === "chart" &&
        r.data.milkType === type &&
        r.data.effective <= at,
    )
    .sort((a, b) => b.data.effective.localeCompare(a.data.effective))[0];
}
export function day(at: Date | string, tz = "Asia/Kolkata") {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(at));
}
export function period(value: string, cycle: 10 | 15) {
  date.parse(value);
  const yearMonth = value.slice(0, 7),
    last = new Date(
      Date.UTC(+value.slice(0, 4), +value.slice(5, 7), 0),
    ).getUTCDate();
  const slot = Math.min(
    Math.floor((+value.slice(8) - 1) / cycle),
    cycle === 10 ? 2 : 1,
  );
  return {
    start: yearMonth + "-" + String(slot * cycle + 1).padStart(2, "0"),
    end:
      yearMonth +
      "-" +
      String(
        slot === (cycle === 10 ? 2 : 1) ? last : (slot + 1) * cycle,
      ).padStart(2, "0"),
  };
}
export const accounts = {
  milk: ["milkExpense", "payable"],
  advance: ["advanceReceivable", "cash"],
  feed: ["feedReceivable", "feedSales"],
  openingPayable: ["openingEquity", "payable"],
  openingAdvance: ["advanceReceivable", "openingEquity"],
  recoverAdvance: ["payable", "advanceReceivable"],
  recoverFeed: ["payable", "feedReceivable"],
  payment: ["payable", "cash"],
  billedReversal: ["advanceReceivable", "milkExpense"],
} as const;
export type Posting = keyof typeof accounts;
export function journal(type: Posting, amount: number, reverse = false) {
  requireThat(
    Number.isSafeInteger(amount) && amount > 0,
    "Journal requires positive paise",
  );
  const [debit, credit] = accounts[type];
  return [
    { account: reverse ? credit : debit, debit: amount, credit: 0 },
    { account: reverse ? debit : credit, debit: 0, credit: amount },
  ];
}
export function balance(rows: Entry[], farmer: string, account: string) {
  return rows
    .filter((r) => r.kind === "journal" && r.data.farmer === farmer)
    .reduce(
      (s, r) =>
        s +
        r.data.lines.reduce(
          (v: number, l: any) =>
            v + (l.account === account ? l.debit - l.credit : 0),
          0,
        ),
      0,
    );
}
export function money(n: number) {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
  }).format(n / 100);
}
export function amountText(n: number, places = 2) {
  return (n / 10 ** places).toFixed(places);
}
export function settlementPreview(
  rows: Entry[],
  farmer: string,
  start: string,
  end: string,
  percent: number,
) {
  date.parse(start);
  date.parse(end);
  requireThat(
    start <= end && Date.parse(end) - Date.parse(start) <= 366 * 86400000,
    "Select a period up to one year",
  );
  const statements = rows.filter(
    (r) => r.kind === "settlement" && r.data.farmer === farmer,
  );
  const used = new Set(statements.flatMap((s) => s.data.sources as string[]));
  const reversed = new Set(
    rows.filter((r) => r.kind === "correction").map((r) => r.data.original),
  );
  const earnings = rows.filter(
    (r) =>
      r.data.farmer === farmer &&
      !used.has(r.id) &&
      !reversed.has(r.id) &&
      ["milk", "openingPayable"].includes(r.kind) &&
      (r.data.billingDate ?? r.data.date) >= start &&
      (r.data.billingDate ?? r.data.date) <= end,
  );
  earnings.sort((a, b) => a.seq - b.seq || a.id.localeCompare(b.id));
  const gross = earnings.reduce((s, r) => s + r.data.amount, 0);
  let budget = Math.floor((gross * percent) / 100),
    debt = 0;
  const allocations: {
    source: string;
    amount: number;
    type: "recoverFeed" | "recoverAdvance";
  }[] = [];
  const recovered = new Map<string, number>();
  for (const s of statements)
    for (const a of s.data.allocations)
      recovered.set(a.source, (recovered.get(a.source) || 0) + a.amount);
  const charges = rows
    .filter(
      (r) =>
        r.data.farmer === farmer &&
        ["advance", "feed", "openingAdvance", "billedReversal"].includes(
          r.kind,
        ) &&
        r.data.date <= end,
    )
    .sort((a, b) => a.data.date.localeCompare(b.data.date) || a.seq - b.seq);
  for (const r of charges) {
    const owed = r.data.amount - (recovered.get(r.id) || 0);
    debt += owed;
    const amount = Math.min(owed, budget);
    if (amount) {
      allocations.push({
        source: r.id,
        amount,
        type: r.kind === "feed" ? "recoverFeed" : "recoverAdvance",
      });
      budget -= amount;
    }
  }
  const recovery = allocations.reduce((s, r) => s + r.amount, 0);
  return {
    farmer,
    start,
    end,
    sources: earnings.map((r) => r.id),
    quantity: earnings.reduce((s, r) => s + (r.data.quantity || 0), 0),
    gross,
    recovery,
    allocations,
    net: gross - recovery,
    carry: debt - recovery,
  };
}
export function paid(rows: Entry[], id: string) {
  return rows
    .filter((r) => r.kind === "payment" && r.data.settlement === id)
    .reduce((s, r) => s + r.data.amount, 0);
}
export function paymentState(rows: Entry[], s: Entry) {
  const p = paid(rows, s.id);
  return p === s.data.net ? "Paid" : p ? "Partially paid" : "Finalized";
}
export function safeCell(s: string) {
  return /^[\s]*[=+@-]/.test(s) || /^[\t\r\n]/.test(s) ? "'" + s : s;
}

const action = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("farmer"),
    id: id.optional(),
    revision: z.number().int().optional(),
    value: farmerSchema,
  }),
  z.strictObject({
    type: z.literal("settings"),
    revision: z.number().int(),
    value: settingsSchema,
  }),
  z.strictObject({
    type: z.literal("draft"),
    id: id.optional(),
    revision: z.number().int().optional(),
    value: chartSchema,
  }),
  z.strictObject({
    type: z.literal("publish"),
    draft: id,
    revision: z.number().int(),
  }),
  z.strictObject({
    type: z.literal("charge"),
    kind: z.enum(["advance", "feed", "openingAdvance", "openingPayable"]),
    farmer: id,
    date,
    amount: paise,
    note: short,
  }),
  z.strictObject({
    type: z.literal("finalize"),
    farmer: id,
    start: date,
    end: date,
    acknowledge: z.boolean(),
    expected: z.string().max(100000),
  }),
  z.strictObject({
    type: z.literal("pay"),
    settlement: id,
    amount: paise,
    date,
    reference: short,
  }),
  z.strictObject({
    type: z.literal("correct"),
    original: id,
    replacement: deliverySchema,
    reason: short,
    billingDate: date,
  }),
  z.strictObject({
    type: z.literal("resolve"),
    review: id,
    decision: z.enum(["dismiss", "post"]),
    reason: short,
    billingDate: date,
  }),
]);
export const commandSchema = z.strictObject({ key: z.uuid(), action }).strict();
export const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .max(180)
  .pipe(z.email());
export const passwordSchema = z.string().min(12).max(128);
export const credentialsSchema = z.strictObject({
  email: emailSchema,
  password: passwordSchema,
  device: z.uuid(),
});
export const registrationSchema = credentialsSchema.extend({
  name: short,
  village: short,
});
export const loginSchema = credentialsSchema.extend({ dairy: id.optional() });
export const memberSchema = z.strictObject({
  email: emailSchema,
  password: passwordSchema.optional(),
  role,
});
export const resetSchema = z
  .strictObject({
    token: z.string().regex(/^[a-f0-9]{64}$/),
    password: passwordSchema.optional(),
    newPassword: passwordSchema.optional(),
    confirmPassword: passwordSchema.optional(),
  })
  .superRefine((v, ctx) => {
    if (
      (!v.password && !v.newPassword) ||
      (v.password && v.newPassword) ||
      (v.newPassword && v.newPassword !== v.confirmPassword)
    )
      ctx.addIssue({
        code: "custom",
        message: "Provide matching new passwords",
      });
  });
export const verificationSchema = z.strictObject({
  verificationChallenge: z.string().regex(/^[a-f0-9]{64}$/),
  otp: z.string().regex(/^\d{6}$/),
});
export const resendSchema = verificationSchema.omit({ otp: true });
export const forgotSchema = z.strictObject({ email: emailSchema });
export type VerificationRequired = {
  code: "EMAIL_VERIFICATION_REQUIRED";
  verificationChallenge: string;
  maskedEmail: string;
  expiresAt: string;
  resendAt: string;
  challengeExpiresAt: string;
  delivery: "sent" | "cooldown" | "failed";
  deliveryCode?: string;
};
