import { useState } from "react";
import {
  day,
  money,
  paid,
  paymentState,
  period,
  scaled,
  settlementPreview,
  type Entry,
} from "@dairysync/domain";
import { useWorkspace } from "./context";
import { api, sync } from "./store";
import { Card, Field, Heading, Stat, SubmitForm, val } from "./ui";
export default function Settlements() {
  const { db, identity, rows, settings, act, notify, refresh } = useWorkspace(),
    [farmer, setFarmer] = useState(""),
    [window, setWindow] = useState(period(day(new Date()), settings.cycle)),
    [preview, setPreview] = useState<ReturnType<
      typeof settlementPreview
    > | null>(null),
    [ack, setAck] = useState(false),
    [devices, setDevices] = useState<any[]>([]),
    [pay, setPay] = useState<Entry | null>(null),
    [error, setError] = useState("");
  const bills = rows
    .filter((r) => r.kind === "settlement")
    .sort((a, b) => b.seq - a.seq);
  return (
    <>
      <Heading
        title="Settlements"
        description="Preview earnings, allocate recoveries, then record actual payments."
      />
      <Card>
        <SubmitForm
          onSubmit={async () => {
            await sync(db, identity);
            await refresh();
            const fresh = await db.rows.toArray();
            setDevices(await api("/devices", identity));
            setPreview(
              settlementPreview(
                fresh,
                farmer,
                window.start,
                window.end,
                settings.recoveryPercent,
              ),
            );
          }}
        >
          <div className="form-grid">
            <Field label="Farmer">
              <select
                required
                value={farmer}
                onChange={(e) => {
                  setFarmer(e.target.value);
                  setPreview(null);
                }}
              >
                <option value="">Select farmer</option>
                {rows
                  .filter((r) => r.kind === "farmer")
                  .map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.data.code} · {f.data.name}
                    </option>
                  ))}
              </select>
            </Field>
            <Field label="From">
              <input
                type="date"
                value={window.start}
                onChange={(e) => {
                  setWindow({ ...window, start: e.target.value });
                  setPreview(null);
                }}
                required
              />
            </Field>
            <Field label="Through · inclusive">
              <input
                type="date"
                value={window.end}
                onChange={(e) => {
                  setWindow({ ...window, end: e.target.value });
                  setPreview(null);
                }}
                required
              />
            </Field>
          </div>
          <button>Preview settlement</button>
        </SubmitForm>
        {preview && (
          <>
            <h3>Draft preview</h3>
            <div className="stats">
              <Stat
                label="Milk / opening earnings"
                value={money(preview.gross)}
              />
              <Stat
                label="Recovery allocation"
                value={money(preview.recovery)}
              />
              <Stat label="Net payable" value={money(preview.net)} />
              <Stat label="Debt carried forward" value={money(preview.carry)} />
            </div>
            <p>
              {preview.sources.length} source entries ·{" "}
              {(preview.quantity / 1000).toFixed(3)} L
            </p>
            <p>
              Recovery capped at {settings.recoveryPercent}% of earnings.
              Outstanding debt remains recoverable.
            </p>
            <details>
              <summary>Registered counter status</summary>
              {devices.map((d) => (
                <p key={d.id}>
                  {d.id} · pending {d.pending} · last seen{" "}
                  {new Date(d.seen).toLocaleString()}
                </p>
              ))}
            </details>
            <label className="check">
              <input
                type="checkbox"
                checked={ack}
                onChange={(e) => setAck(e.target.checked)}
              />{" "}
              I acknowledge any stale counters. Later entries will require
              review and an open adjustment date.
            </label>
            <button
              disabled={!preview.sources.length}
              onClick={async () => {
                try {
                  setError("");
                  await act({
                    type: "finalize",
                    farmer,
                    ...window,
                    acknowledge: ack,
                    expected: JSON.stringify(preview),
                  });
                  setPreview(null);
                  notify("Settlement finalized");
                } catch (e) {
                  setError((e as Error).message);
                }
              }}
            >
              Finalize statement
            </button>
            {error && (
              <p className="error" role="alert">
                {error}
              </p>
            )}
          </>
        )}
      </Card>
      <Card>
        <h2>Finalized statements</h2>
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>Farmer / period</th>
                <th>Earnings</th>
                <th>Recovery</th>
                <th>Net payable</th>
                <th>Paid</th>
                <th>Status</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {bills.slice(0, 100).map((s) => (
                <tr key={s.id}>
                  <td>
                    <b>{s.data.farmerName}</b>
                    <small>
                      {s.data.start} — {s.data.end}
                    </small>
                  </td>
                  <td>{money(s.data.gross)}</td>
                  <td>{money(s.data.recovery)}</td>
                  <td>{money(s.data.net)}</td>
                  <td>{money(paid(rows, s.id))}</td>
                  <td>{paymentState(rows, s)}</td>
                  <td>
                    <button
                      className="text-button"
                      disabled={paid(rows, s.id) >= s.data.net}
                      onClick={() => setPay(s)}
                    >
                      Record payment
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {!bills.length && (
            <p className="empty">Finalized statements will appear here.</p>
          )}
        </div>
      </Card>
      {pay && (
        <Card>
          <h2>Record payment · {pay.data.farmerName}</h2>
          <p>Outstanding {money(pay.data.net - paid(rows, pay.id))}</p>
          <SubmitForm
            onSubmit={async (f) => {
              await act({
                type: "pay",
                settlement: pay.id,
                amount: scaled(val(f, "amount"), 2),
                date: val(f, "date"),
                reference: val(f, "reference"),
              });
              setPay(null);
              notify("Payment recorded");
            }}
          >
            <div className="form-grid">
              <Field label="Amount ₹">
                <input name="amount" inputMode="decimal" required />
              </Field>
              <Field label="Payment date">
                <input
                  name="date"
                  type="date"
                  defaultValue={day(new Date())}
                  required
                />
              </Field>
              <Field label="Unique payment reference">
                <input name="reference" required maxLength={100} />
              </Field>
            </div>
            <p>
              Record the payment after confirming it through your cash or bank
              records.
            </p>
            <button>Record actual payment</button>
          </SubmitForm>
        </Card>
      )}
    </>
  );
}
