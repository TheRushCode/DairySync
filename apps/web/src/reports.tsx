import { useState } from "react";
import {
  day,
  money,
  amountText,
  safeCell,
  paymentState,
  balance,
} from "@dudhdairy/domain";
import { useWorkspace } from "./context";
import { Card, Field, Heading, Pager, Stat } from "./ui";
export default function Reports() {
  const { rows, notify } = useWorkspace(),
    [start, setStart] = useState(day(new Date()).slice(0, 7) + "-01"),
    [end, setEnd] = useState(day(new Date())),
    [kind, setKind] = useState("milk"),
    [page, setPage] = useState(0);
  const reversed = new Set(
    rows.filter((r) => r.kind === "correction").map((r) => r.data.original),
  );
  const selected = rows
    .filter(
      (r) =>
        r.kind === kind &&
        (r.data.date || r.data.end) >= start &&
        (r.data.date || r.data.end) <= end &&
        (kind !== "milk" || !reversed.has(r.id)),
    )
    .sort((a, b) => a.seq - b.seq);
  const valid =
    start <= end && Date.parse(end) - Date.parse(start) <= 366 * 86400000;
  const data = valid ? selected : [];
  const farmers = rows.filter((r) => r.kind === "farmer");
  const table = data.map((r) => [
    r.data.date || r.data.end,
    farmers.find((f) => f.id === r.data.farmer)?.data.name || "",
    kind === "milk"
      ? r.data.milkType + " / " + r.data.shift
      : r.data.reference || kind,
    kind === "milk" ? amountText(r.data.quantity, 3) : "",
    money(r.data.amount ?? r.data.net ?? 0),
    kind === "settlement" ? paymentState(rows, r) : "Accepted",
  ]);
  async function xlsx() {
    try {
      const { default: write } = await import("write-excel-file/browser");
      const sheet = [
        ["Date", "Farmer", "Description", "Litres", "Amount INR", "State"],
        ...table,
      ].map((row) =>
        row.map((value) => ({ value: safeCell(String(value)), type: String })),
      );
      await write(sheet).toFile("dudhdairy-" + kind + "-" + start + ".xlsx");
      notify("Worksheet exported. Payment status is unchanged.");
    } catch (e) {
      notify((e as Error).message);
    }
  }
  return (
    <>
      <Heading
        title="Reports"
        description="Accepted records, grouped by the selected business dates."
      />
      <Card>
        <div className="form-grid">
          <Field label="From">
            <input
              type="date"
              value={start}
              onChange={(e) => {
                setStart(e.target.value);
                setPage(0);
              }}
            />
          </Field>
          <Field label="Through">
            <input
              type="date"
              value={end}
              onChange={(e) => {
                setEnd(e.target.value);
                setPage(0);
              }}
            />
          </Field>
          <Field label="Report">
            <select
              value={kind}
              onChange={(e) => {
                setKind(e.target.value);
                setPage(0);
              }}
            >
              {[
                ["milk", "Collection report"],
                ["advance", "Cash advances"],
                ["feed", "Feed charges"],
                ["settlement", "Generic payout worksheet"],
                ["payment", "Payments"],
                ["journal", "Journal and recoveries"],
              ].map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </select>
          </Field>
        </div>
        {!valid && (
          <p className="error">Choose a valid window of up to one year.</p>
        )}
        <div className="actions">
          <button onClick={() => void xlsx()} disabled={!data.length}>
            Export XLSX
          </button>
          <button className="secondary" onClick={() => window.print()}>
            Print / Save PDF
          </button>
        </div>
        <p>
          Generic payout worksheets require manual bank processing. Exporting
          keeps payment status unchanged.
        </p>
      </Card>
      <div id="print-area">
        <h2 className="print-only">
          DudhDairy · {kind} · {start} to {end}
        </h2>
        {kind === "milk" && (
          <div className="stats">
            {["Cow", "Buffalo"].map((type) => {
              const stream = data.filter((r) => r.data.milkType === type),
                qty = stream.reduce((s, r) => s + r.data.quantity, 0);
              return (
                <Card key={type}>
                  <h3>{type}</h3>
                  <Stat label="Litres" value={amountText(qty, 3)} />
                  <p>
                    Weighted Fat / SNF{" "}
                    {qty
                      ? (
                          stream.reduce(
                            (s, r) => s + r.data.fat * r.data.quantity,
                            0,
                          ) /
                          qty /
                          100
                        ).toFixed(2)
                      : "—"}{" "}
                    /{" "}
                    {qty
                      ? (
                          stream.reduce(
                            (s, r) => s + r.data.snf * r.data.quantity,
                            0,
                          ) /
                          qty /
                          100
                        ).toFixed(2)
                      : "—"}
                  </p>
                  <p>
                    Morning{" "}
                    {amountText(
                      stream
                        .filter((r) => r.data.shift === "Morning")
                        .reduce((s, r) => s + r.data.quantity, 0),
                      3,
                    )}{" "}
                    L · Evening{" "}
                    {amountText(
                      stream
                        .filter((r) => r.data.shift === "Evening")
                        .reduce((s, r) => s + r.data.quantity, 0),
                      3,
                    )}{" "}
                    L
                  </p>
                </Card>
              );
            })}
          </div>
        )}
        <Card>
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  {[
                    "Date",
                    "Farmer",
                    "Description",
                    "Litres",
                    "Amount",
                    "State",
                  ].map((h) => (
                    <th key={h}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {table.slice(page * 20, page * 20 + 20).map((r, i) => (
                  <tr key={i}>
                    {r.map((c, j) => (
                      <td key={j}>{c}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
            {!data.length && (
              <p className="empty">No accepted records in this window.</p>
            )}
          </div>
          <Pager count={table.length} page={page} setPage={setPage} />
        </Card>
        <Card>
          <h2>Current outstanding balances</h2>
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Farmer</th>
                  <th>Dairy owes farmer</th>
                  <th>Recoverable from farmer</th>
                </tr>
              </thead>
              <tbody>
                {farmers.slice(0, 100).map((f) => (
                  <tr key={f.id}>
                    <td>{f.data.name}</td>
                    <td>{money(-balance(rows, f.id, "payable"))}</td>
                    <td>
                      {money(
                        balance(rows, f.id, "advanceReceivable") +
                          balance(rows, f.id, "feedReceivable"),
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      </div>
    </>
  );
}
