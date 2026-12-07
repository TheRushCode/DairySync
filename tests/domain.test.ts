import { test } from "node:test";
import assert from "node:assert/strict";
import {
  price,
  scaled,
  journal,
  derive,
  period,
  settlementPreview,
  activeChart,
  chartSchema,
  safeCell,
  type Chart,
  type Entry,
} from "@dudhdairy/domain";
const chart: Chart = {
  name: "Synthetic",
  milkType: "Cow",
  unit: "L",
  effective: "2020-01-01T00:00:00.000Z",
  pricing: { mode: "MATRIX", cells: [{ fat: 410, snf: 850, rate: 3750 }] },
};
const input = {
  quantity: 125,
  unit: "L" as const,
  fat: 410,
  snf: 850,
  method: "measured" as const,
  clr: null,
};
test("money rounds half up per collection", () =>
  assert.deepEqual(price(chart, input), { rate: 3750, amount: 469 }));
test("matrix rejects missing cells", () =>
  assert.throws(() => price(chart, { ...input, fat: 411 })));
test("formula rounds rates before receipt amounts", () => {
  const formula: Chart = {
    ...chart,
    pricing: {
      mode: "FORMULA",
      base: 1800,
      fatCoefficient: 300,
      snfCoefficient: 75,
    },
  };
  assert.deepEqual(price(formula, { ...input, quantity: 1000 }), {
    rate: 3668,
    amount: 3668,
  });
  assert.throws(() => price(formula, { ...input, fat: 2001 }));
  assert.throws(() => price(formula, { ...input, quantity: 0 }));
});
test("quantity and rate basis cannot be substituted", () => {
  assert.throws(() => price(chart, { ...input, unit: "kg" as "L" }));
});
test("duplicate matrix coordinates reject publication schema", () => {
  assert.throws(() =>
    chartSchema.parse({
      ...chart,
      pricing: {
        mode: "MATRIX",
        cells: [
          { fat: 410, snf: 850, rate: 3750 },
          { fat: 410, snf: 850, rate: 3800 },
        ],
      },
    }),
  );
});
test("historical effective versions remain selectable", () => {
  const row = (id: string, effective: string): Entry => ({
    id,
    kind: "chart",
    seq: 1,
    actor: "u",
    device: "d",
    received: "",
    data: { ...chart, effective },
  });
  const rows = [
    row("old", "2020-01-01T00:00:00.000Z"),
    row("new", "2026-12-01T00:00:00.000Z"),
  ];
  assert.equal(activeChart(rows, "Cow", "2026-11-30T23:59:59.000Z")?.id, "old");
  assert.equal(activeChart(rows, "Cow", "2026-12-01T00:00:00.000Z")?.id, "new");
  assert.equal(
    activeChart(rows, "Buffalo", "2026-12-02T00:00:00.000Z"),
    undefined,
  );
});
test("spreadsheet text cannot become an executable formula", () => {
  for (const text of [
    "=SUM(A1)",
    "+1",
    "-1",
    "@SUM(A1)",
    "  =cmd",
    "\tformula",
  ])
    assert.equal(safeCell(text), "'" + text);
  assert.equal(safeCell("Farmer name"), "Farmer name");
});
test("decimal parsing preserves thousandths", () => {
  assert.equal(scaled("12.345", 3), 12345);
  assert.throws(() => scaled("12.3456", 3));
});
test("derived quality requires recorded input", () => {
  assert.equal(derive(2800, 400), 820);
  assert.throws(() => price(chart, { ...input, method: "clr-v1" }));
});
test("journals balance and reverse both sides", () => {
  const original = journal("milk", 12345),
    reverse = journal("milk", 12345, true);
  assert.equal(
    original.reduce((v, l) => v + l.debit - l.credit, 0),
    0,
  );
  assert.equal(original[0].account, reverse[1].account);
});
test("final periods include leap day and month end", () => {
  assert.deepEqual(period("2024-02-29", 10), {
    start: "2024-02-21",
    end: "2024-02-29",
  });
  assert.deepEqual(period("2026-12-31", 15), {
    start: "2026-12-16",
    end: "2026-12-31",
  });
});
test("recovery is capped and carried debt survives", () => {
  const row = (
    id: string,
    kind: string,
    data: Record<string, unknown>,
  ): Entry => ({
    id,
    kind,
    data: { farmer: "f", date: "2026-12-01", ...data },
    seq: 1,
    actor: "u",
    device: "d",
    received: "",
  });
  const rows = [
    row("milk", "milk", { amount: 10000, quantity: 1000 }),
    row("advance", "advance", { amount: 15000 }),
  ];
  const p = settlementPreview(rows, "f", "2026-12-01", "2026-12-10", 100);
  assert.equal(p.net, 0);
  assert.equal(p.recovery, 10000);
  assert.equal(p.carry, 5000);
  rows.push(row("bill", "settlement", p));
  const again = settlementPreview(rows, "f", "2026-12-01", "2026-12-10", 100);
  assert.equal(again.gross, 0);
  assert.equal(again.recovery, 0);
  assert.equal(again.carry, 5000);
});
