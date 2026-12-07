import { useState } from "react";
import { balance, day, money, scaled, type Entry } from "@dudhdairy/domain";
import { useTranslation } from "react-i18next";
import { useWorkspace } from "./context";
import { Card, Field, Heading, Pager, Stat, SubmitForm, val } from "./ui";
export default function Farmers() {
  const { rows, act, identity, notify } = useWorkspace(),
    { t } = useTranslation();
  const [search, setSearch] = useState(""),
    [selected, setSelected] = useState<Entry | null>(null),
    [edit, setEdit] = useState<Entry | null | undefined>(undefined),
    [page, setPage] = useState(0);
  const farmers = rows.filter(
    (r) =>
      r.kind === "farmer" &&
      (r.data.name + " " + r.data.code)
        .toLowerCase()
        .includes(search.toLowerCase()),
  );
  const entries = selected
    ? rows
        .filter((r) => r.kind === "journal" && r.data.farmer === selected.id)
        .sort((a, b) => b.seq - a.seq)
    : [];
  return (
    <>
      <Heading
        title="Farmers & Khata"
        description="Every farmer. Every rupee. A shared record."
      >
        {identity.role === "owner" && (
          <button onClick={() => setEdit(null)}>+ Add farmer</button>
        )}
      </Heading>
      <input
        aria-label="Search farmers"
        placeholder="Search code or name"
        value={search}
        onChange={(e) => {
          setSearch(e.target.value);
          setPage(0);
        }}
      />
      {edit !== undefined && (
        <Card>
          <h2>{edit ? "Edit farmer" : "New farmer"}</h2>
          <SubmitForm
            key={edit?.id || "new"}
            onSubmit={async (f) => {
              await act({
                type: "farmer",
                ...(edit ? { id: edit.id, revision: edit.seq } : {}),
                value: {
                  code: val(f, "code"),
                  name: val(f, "name"),
                  village: val(f, "village"),
                  phone: val(f, "phone"),
                  milkTypes: f.getAll("milkTypes"),
                  active: f.has("active"),
                  ...(val(f, "bank") ? { bank: val(f, "bank") } : {}),
                  ...(val(f, "upi") ? { upi: val(f, "upi") } : {}),
                },
              });
              setEdit(undefined);
              notify("Farmer saved");
            }}
          >
            <div className="form-grid">
              {["code", "name", "village", "phone"].map((k) => (
                <Field label={k} key={k}>
                  <input
                    name={k}
                    defaultValue={edit?.data[k]}
                    required={k !== "phone"}
                  />
                </Field>
              ))}
              <Field label="Bank details · encrypted on server">
                <input
                  name="bank"
                  placeholder={edit?.data.bankMask || "Optional"}
                />
              </Field>
              <Field label="UPI">
                <input name="upi" placeholder="Optional" />
              </Field>
            </div>
            <div className="actions">
              {["Cow", "Buffalo"].map((m) => (
                <label key={m}>
                  <input
                    type="checkbox"
                    name="milkTypes"
                    value={m}
                    defaultChecked={
                      edit ? edit.data.milkTypes.includes(m) : true
                    }
                  />{" "}
                  {t(m)}
                </label>
              ))}
              <label>
                <input
                  name="active"
                  type="checkbox"
                  defaultChecked={edit?.data.active ?? true}
                />{" "}
                Active
              </label>
            </div>
            <div className="actions">
              <button>Save farmer</button>
              <button
                type="button"
                className="secondary"
                onClick={() => setEdit(undefined)}
              >
                Cancel
              </button>
            </div>
          </SubmitForm>
        </Card>
      )}
      <Card>
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>Code</th>
                <th>Farmer</th>
                <th>Village</th>
                <th>Status</th>
                <th>Dairy owes farmer</th>
                <th>Khata</th>
              </tr>
            </thead>
            <tbody>
              {farmers.slice(page * 20, page * 20 + 20).map((f) => (
                <tr key={f.id}>
                  <td>{f.data.code}</td>
                  <td>
                    <b>{f.data.name}</b>
                    <small>{f.data.milkTypes.join(" · ")}</small>
                  </td>
                  <td>{f.data.village}</td>
                  <td>{f.data.active ? "Active" : "Inactive"}</td>
                  <td>{money(-balance(rows, f.id, "payable"))}</td>
                  <td>
                    <button
                      className="text-button"
                      onClick={() => setSelected(f)}
                    >
                      Open
                    </button>
                    {identity.role === "owner" && (
                      <button
                        className="text-button"
                        onClick={() => setEdit(f)}
                      >
                        Edit
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <Pager count={farmers.length} page={page} setPage={setPage} />
      </Card>
      {selected && (
        <Card>
          <div id="print-area">
            <h2>
              {t("Farmer statement")} · {selected.data.name}
            </h2>
            <div className="stats">
              <Stat
                label="Dairy owes farmer"
                value={money(-balance(rows, selected.id, "payable"))}
              />
              <Stat
                label="Recoverable from farmer"
                value={money(
                  balance(rows, selected.id, "advanceReceivable") +
                    balance(rows, selected.id, "feedReceivable"),
                )}
              />
            </div>
            <p>Accepted ledger entries · {entries.length} journals</p>
            <div className="table-scroll">
              <table>
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Event</th>
                    <th>Amount</th>
                    <th>Debit → Credit</th>
                  </tr>
                </thead>
                <tbody>
                  {entries.slice(0, 200).map((r) => (
                    <tr key={r.id}>
                      <td>{r.data.date}</td>
                      <td>{r.data.type}</td>
                      <td>{money(r.data.amount)}</td>
                      <td>
                        {r.data.lines.map((l: any) => l.account).join(" → ")}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
          <button onClick={() => window.print()}>
            {t("Print / Save PDF")}
          </button>
          <p>
            Showing up to 200 journals. Use date-range reports for a longer
            history.
          </p>
        </Card>
      )}
    </>
  );
}
export function Charges() {
  const { rows, act, notify } = useWorkspace();
  return (
    <>
      <Heading
        title="Advances & Feed"
        description="Record disbursements and charges once. Recover them through settlements."
      />
      <Card>
        <SubmitForm
          resetOnSuccess
          onSubmit={async (f) => {
            await act({
              type: "charge",
              kind: val(f, "kind"),
              farmer: val(f, "farmer"),
              date: val(f, "date"),
              amount: scaled(val(f, "amount"), 2),
              note: val(f, "note"),
            });
            notify("Journal posted");
          }}
        >
          <div className="form-grid">
            <Field label="Farmer">
              <select name="farmer" required>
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
            <Field label="Transaction">
              <select name="kind">
                <option value="advance">Cash advance</option>
                <option value="feed">Feed charged</option>
                <option value="openingPayable">
                  Opening amount owed to farmer
                </option>
                <option value="openingAdvance">
                  Opening recoverable advance
                </option>
              </select>
            </Field>
            <Field label="Date">
              <input
                type="date"
                name="date"
                defaultValue={day(new Date())}
                required
              />
            </Field>
            <Field label="Amount ₹">
              <input name="amount" inputMode="decimal" required />
            </Field>
            <Field label="Reference / reason">
              <input name="note" required maxLength={100} />
            </Field>
          </div>
          <button>Post transaction</button>
        </SubmitForm>
      </Card>
    </>
  );
}
