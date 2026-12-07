import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  activeChart,
  chartSchema,
  day,
  derive,
  price,
  scaled,
  amountText,
  money,
  type Delivery,
  type Entry,
} from "@dudhdairy/domain";
import { saveDelivery } from "./store";
import { useWorkspace } from "./context";
import { Card, Field, Heading, Pager, Stat } from "./ui";
import { Receipt } from "./print";
export default function Collect() {
  const { t } = useTranslation(),
    { db, identity, rows, settings, refresh, notify } = useWorkspace();
  const [code, setCode] = useState(""),
    [quantity, setQuantity] = useState(""),
    [fat, setFat] = useState(""),
    [snf, setSnf] = useState(""),
    [method, setMethod] = useState("measured"),
    [milkType, setMilk] = useState<"Cow" | "Buffalo">("Cow"),
    [shift, setShift] = useState<"Morning" | "Evening">(settings.shift),
    [date, setDate] = useState(day(new Date(), settings.timezone)),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [receipt, setReceipt] = useState<Entry | null>(null),
    [page, setPage] = useState(0);
  const input = useRef<HTMLInputElement>(null),
    saving = useRef(false);
  const farmers = rows.filter((r) => r.kind === "farmer" && r.data.active);
  const farmer = farmers.find(
    (r) =>
      r.data.code.toLowerCase() === code.toLowerCase() ||
      r.data.name.toLowerCase() === code.toLowerCase(),
  );
  const at = new Date().toISOString(),
    chart = activeChart(rows, milkType, at);
  let delivery: Delivery | undefined,
    calculationError = "";
  try {
    if (!farmer) throw new Error("Select a farmer by code or name");
    if (!chart) throw new Error("Publish a rate chart before collecting");
    const q = scaled(quantity, 3),
      f = scaled(fat, 2),
      quality = scaled(snf, 2);
    const reading = {
      quantity: q,
      fat: f,
      snf: method === "measured" ? quality : derive(quality, f),
      clr: method === "measured" ? null : quality,
      method: method as "measured" | "clr-v1",
      unit: "L" as const,
    };
    delivery = {
      ...reading,
      ...price(chartSchema.parse(chart.data), reading),
      farmer: farmer.id,
      chart: chart.id,
      milkType,
      shift,
      date,
      at,
      policy: "litre-v1",
    };
  } catch (e) {
    calculationError = e instanceof Error ? e.message : "Check input";
  }
  const recent = rows
    .filter(
      (r) =>
        ["milk", "localMilk"].includes(r.kind) &&
        r.data.date === date &&
        r.data.shift === shift,
    )
    .sort((a, b) => b.received.localeCompare(a.received));
  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (saving.current || !delivery) return;
    saving.current = true;
    setBusy(true);
    setError("");
    try {
      if (!farmer?.data.milkTypes.includes(milkType))
        throw new Error("Farmer does not supply this milk type");
      const duplicate = recent.some(
        (r) =>
          r.data.farmer === delivery!.farmer &&
          r.data.quantity === delivery!.quantity &&
          r.data.fat === delivery!.fat &&
          r.data.snf === delivery!.snf,
      );
      if (
        (duplicate ||
          delivery.quantity > settings.warnLitres * 1000 ||
          delivery.fat < 200 ||
          delivery.fat > 1000) &&
        !confirm(
          "Unusual values or a similar delivery already exists. Save this delivery?",
        )
      )
        return;
      const key = await saveDelivery(db, identity, delivery);
      await refresh();
      setReceipt((await db.rows.get(key))!);
      notify(t("Saved on this device"));
      setCode("");
      setQuantity("");
      setFat("");
      setSnf("");
      input.current?.focus();
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : "Local storage write failed. Entry was not saved.",
      );
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }
  return (
    <>
      <Heading
        title="Milk Collection"
        description="A clear record of every delivery."
      />
      <div className="collection-grid">
        <Card>
          <form
            onSubmit={save}
            onKeyDown={(e) => {
              if (e.key === "Enter" && e.target instanceof HTMLInputElement) {
                e.preventDefault();
                const inputs = Array.from(
                  e.currentTarget.querySelectorAll<
                    HTMLInputElement | HTMLButtonElement
                  >("input,button[type=submit]"),
                );
                inputs[inputs.indexOf(e.target) + 1]?.focus();
              }
            }}
          >
            <div className="form-grid">
              <Field label="Date">
                <input
                  type="date"
                  value={date}
                  onChange={(e) => setDate(e.target.value)}
                  required
                />
              </Field>
              <Field label="Shift">
                <select
                  value={shift}
                  onChange={(e) => setShift(e.target.value as typeof shift)}
                >
                  <option value="Morning">{t("Morning")}</option>
                  <option value="Evening">{t("Evening")}</option>
                </select>
              </Field>
            </div>
            <div className="segmented">
              {(["Cow", "Buffalo"] as const).map((m) => (
                <button
                  type="button"
                  key={m}
                  aria-pressed={m === milkType}
                  onClick={() => setMilk(m)}
                >
                  {t(m)}
                </button>
              ))}
            </div>
            <Field label="Farmer">
              <input
                ref={input}
                autoFocus
                list="farmers"
                placeholder="Farmer code or name"
                value={code}
                onChange={(e) => setCode(e.target.value)}
                required
                autoComplete="off"
              />
              <datalist id="farmers">
                {farmers.map((f) => (
                  <option key={f.id} value={f.data.code}>
                    {f.data.name} · {f.data.village}
                  </option>
                ))}
              </datalist>
            </Field>
            <div className="farmer-preview">
              {farmer ? (
                <>
                  <strong>{farmer.data.name}</strong>
                  <span>
                    {farmer.data.village} · {farmer.data.code}
                  </span>
                </>
              ) : (
                <span>Identify the farmer to begin</span>
              )}
            </div>
            <div className="form-grid readings">
              <Field label="Quantity (L)">
                <input
                  inputMode="decimal"
                  value={quantity}
                  onChange={(e) => setQuantity(e.target.value)}
                  placeholder="0.000"
                  required
                />
              </Field>
              <Field label="Fat (%)">
                <input
                  inputMode="decimal"
                  value={fat}
                  onChange={(e) => setFat(e.target.value)}
                  placeholder="0.00"
                  required
                />
              </Field>
              <Field
                label={
                  method === "measured" ? "SNF (%)" : "CLR · estimated SNF"
                }
              >
                <input
                  inputMode="decimal"
                  value={snf}
                  onChange={(e) => setSnf(e.target.value)}
                  placeholder="0.00"
                  required
                />
              </Field>
            </div>
            {settings.derivedSnf && (
              <Field label="Quality method">
                <select
                  value={method}
                  onChange={(e) => setMethod(e.target.value)}
                >
                  <option value="measured">Measured SNF</option>
                  <option value="clr-v1">Estimate SNF from CLR</option>
                </select>
              </Field>
            )}
            <div className="mobile-amount">
              <span>
                {delivery ? money(delivery.rate) + " / L" : calculationError}
              </span>
              <strong>{money(delivery?.amount || 0)}</strong>
            </div>
            <button
              className="primary save"
              type="submit"
              disabled={!delivery || busy || identity.role === "accountant"}
            >
              {busy ? "Saving…" : t("Save collection")} <span>↵</span>
            </button>
            {error && (
              <p className="error" role="alert">
                {error}
              </p>
            )}
          </form>
        </Card>
        <Card className="amount-panel">
          <p className="eyebrow">DELIVERY VALUE</p>
          <div className="total">{money(delivery?.amount || 0)}</div>
          <p>
            {delivery ? money(delivery.rate) + " / litre" : calculationError}
          </p>
          <hr />
          <Stat
            label="Rate chart"
            value={chart?.data.name || "No active chart"}
          />
          <Stat
            label="Quality"
            value={
              delivery
                ? amountText(delivery.fat) + " / " + amountText(delivery.snf)
                : "—"
            }
          />
          <div className="note">
            Saved on this device first.
            <br />
            Accepted entries appear in the shared dairy ledger after sync.
          </div>
          <small>
            Litres · precision 0.001 L<br />
            Receipt totals rounded to paise
          </small>
        </Card>
      </div>
      <Heading
        title="Recent collections"
        description={date + " · " + t(shift)}
      />
      <Card>
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>Farmer</th>
                <th>Milk</th>
                <th>Quantity</th>
                <th>Fat / SNF</th>
                <th>Amount</th>
                <th>Status</th>
                <th>Receipt</th>
              </tr>
            </thead>
            <tbody>
              {recent.slice(page * 20, page * 20 + 20).map((r) => (
                <tr key={r.id}>
                  <td>{rows.find((f) => f.id === r.data.farmer)?.data.name}</td>
                  <td>{t(r.data.milkType)}</td>
                  <td>{amountText(r.data.quantity, 3)} L</td>
                  <td>
                    {amountText(r.data.fat)} / {amountText(r.data.snf)}
                  </td>
                  <td>
                    <b>{money(r.data.amount)}</b>
                  </td>
                  <td>
                    {r.kind === "localMilk" ? "Local · pending" : "Accepted"}
                  </td>
                  <td>
                    <button
                      className="text-button"
                      onClick={() => setReceipt(r)}
                    >
                      View
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {!recent.length && (
            <p className="empty">Your first delivery will appear here.</p>
          )}
        </div>
        <Pager count={recent.length} page={page} setPage={setPage} />
      </Card>
      {receipt && (
        <Receipt
          row={receipt}
          close={() => {
            setReceipt(null);
            input.current?.focus();
          }}
        />
      )}
    </>
  );
}
