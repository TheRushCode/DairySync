import { useState } from "react";
import {
  day,
  price,
  chartSchema,
  scaled,
  type Delivery,
} from "@dairysync/domain";
import { useWorkspace } from "./context";
import { api, download, pull, recoverPending } from "./store";
import { Card, Field, Heading, SubmitForm, val } from "./ui";
export default function Settings() {
  const { db, identity, rows, settings, act, notify, outbox, refresh } =
      useWorkspace(),
    [backup, setBackup] = useState<any>(null),
    [restorePreview, setRestorePreview] = useState<any>(null),
    [devices, setDevices] = useState<any[]>([]);
  const reviews = rows.filter(
    (r) => r.kind === "review" && r.data.state === "open",
  );
  return (
    <>
      <Heading
        title="Settings"
        description="Dairy preferences, counter recovery and an auditable review trail."
      />
      {identity.role === "owner" && (
        <Card>
          <h2>Dairy preferences</h2>
          <SubmitForm
            onSubmit={async (f) => {
              await act({
                type: "settings",
                revision: rows.find((r) => r.kind === "settings")!.seq,
                value: {
                  ...settings,
                  name: val(f, "name"),
                  village: val(f, "village"),
                  contact: val(f, "contact"),
                  timezone: val(f, "timezone"),
                  language: val(f, "language"),
                  shift: val(f, "shift"),
                  cycle: Number(val(f, "cycle")),
                  recoveryPercent: Number(val(f, "recoveryPercent")),
                  warnLitres: Number(val(f, "warnLitres")),
                  derivedSnf: f.has("derivedSnf"),
                  receiptFooter: val(f, "receiptFooter"),
                },
              });
              notify("Preferences saved");
            }}
          >
            <div className="form-grid">
              {["name", "village", "contact", "timezone", "receiptFooter"].map(
                (k) => (
                  <Field label={k} key={k}>
                    <input
                      name={k}
                      defaultValue={(settings as any)[k]}
                      required={["name", "village", "timezone"].includes(k)}
                    />
                  </Field>
                ),
              )}
              <Field label="Language">
                <select name="language" defaultValue={settings.language}>
                  <option value="en">English</option>
                  <option value="mr">मराठी</option>
                  <option value="hi">हिन्दी</option>
                </select>
              </Field>
              <Field label="Default shift">
                <select name="shift" defaultValue={settings.shift}>
                  <option>Morning</option>
                  <option>Evening</option>
                </select>
              </Field>
              <Field label="Billing cycle">
                <select name="cycle" defaultValue={settings.cycle}>
                  <option value="10">10 days</option>
                  <option value="15">15 days</option>
                </select>
              </Field>
              {["recoveryPercent", "warnLitres"].map((k) => (
                <Field label={k} key={k}>
                  <input
                    type="number"
                    name={k}
                    defaultValue={(settings as any)[k]}
                    min="0"
                    required
                  />
                </Field>
              ))}
            </div>
            <label className="check">
              <input
                name="derivedSnf"
                type="checkbox"
                defaultChecked={settings.derivedSnf}
              />{" "}
              Enable estimated SNF from CLR using CLR / 4 + 0.21 × Fat + 0.36
            </label>
            <button>Save preferences</button>
          </SubmitForm>
        </Card>
      )}
      <Card>
        <h2>Counter storage and pending work</h2>
        <p>
          Offline authorization expires{" "}
          {new Date(identity.expires).toLocaleString()}. Reauthenticate online
          to renew it. Browser storage may be cleared or evicted.
        </p>
        <div className="actions">
          <button
            className="secondary"
            onClick={() =>
              void navigator.storage
                .persist()
                .then((v) =>
                  notify(
                    v
                      ? "Persistent storage granted. Keep backups."
                      : "Browser declined persistent storage. Keep backups.",
                  ),
                )
            }
          >
            Request persistent storage
          </button>
          <button
            className="secondary"
            onClick={async () =>
              download("dairysync-pending-sensitive.json", {
                version: 1,
                user: identity.user,
                dairy: identity.dairy,
                outbox: await db.outbox.toArray(),
                commands: (await db.meta.toArray()).filter((m) =>
                  m.key.startsWith("command-"),
                ),
              })
            }
          >
            Export pending work
          </button>
          <button
            className="secondary"
            onClick={() =>
              void api("/devices", identity)
                .then(setDevices)
                .catch((e) => notify(e.message))
            }
          >
            Check counters
          </button>
        </div>
        <p>
          Pending-work exports contain farmer information and are unencrypted.
          Store them privately.
        </p>
        <Field label="Recover pending-work export">
          <input
            type="file"
            accept=".json"
            onChange={async (e) => {
              try {
                const file = e.target.files?.[0];
                if (
                  !file ||
                  file.size > 8_000_000 ||
                  !file.name.endsWith(".json")
                )
                  throw new Error("Choose a JSON backup smaller than 8 MB");
                const raw = JSON.parse(await file.text());
                const count = await recoverPending(db, identity, raw);
                if (
                  confirm(
                    "Recover " + count + " pending entries for this account?",
                  )
                ) {
                  await recoverPending(db, identity, raw, true);
                  await refresh();
                  notify("Pending entries recovered");
                }
              } catch (error) {
                notify((error as Error).message);
              }
            }}
          />
        </Field>
        {devices.map((d) => (
          <p key={d.id}>
            {d.id} · {d.pending} pending · {new Date(d.seen).toLocaleString()}
          </p>
        ))}
        {outbox
          .filter((w) => w.state !== "acknowledged")
          .map((w) => (
            <p key={w.key}>
              {w.key.slice(0, 8)} · {w.state} · {w.message || "Waiting to sync"}
            </p>
          ))}
      </Card>
      {identity.role !== "operator" && (
        <Card>
          <h2>Resolve sync reviews</h2>
          {!reviews.length && <p>No unresolved server reviews.</p>}
          {reviews.map((r) => (
            <SubmitForm
              key={r.id}
              onSubmit={async (f) => {
                await act({
                  type: "resolve",
                  review: r.id,
                  decision: val(f, "decision"),
                  reason: val(f, "reason"),
                  billingDate: val(f, "billingDate"),
                });
                notify("Review decision recorded");
              }}
            >
              <h3>{r.data.issue}</h3>
              <p>
                Original collection {r.data.mutation.key} · {r.data.date}
              </p>
              <div className="form-grid">
                <Field label="Decision">
                  <select name="decision">
                    <option value="post">Post to open adjustment date</option>
                    <option value="dismiss">Dismiss with reason</option>
                  </select>
                </Field>
                <Field label="Adjustment date">
                  <input
                    name="billingDate"
                    type="date"
                    defaultValue={day(new Date())}
                    required
                  />
                </Field>
                <Field label="Reason">
                  <input name="reason" required />
                </Field>
              </div>
              <button>Record resolution</button>
            </SubmitForm>
          ))}
        </Card>
      )}
      {identity.role !== "operator" && (
        <Card>
          <h2>Correct a posted collection</h2>
          <p>
            The original stays in the audit trail. A linked reversal and
            replacement are posted together.
          </p>
          <SubmitForm
            onSubmit={async (f) => {
              const original = rows.find((r) => r.id === val(f, "original"))!;
              const d = original.data as Delivery;
              const chart = rows.find((r) => r.id === d.chart)!;
              const replacement = {
                ...d,
                quantity: scaled(val(f, "quantity"), 3),
              };
              delete (replacement as any).billingDate;
              Object.assign(
                replacement,
                price(chartSchema.parse(chart.data), replacement),
              );
              await act({
                type: "correct",
                original: original.id,
                replacement,
                reason: val(f, "reason"),
                billingDate: val(f, "billingDate"),
              });
              notify("Correction posted");
            }}
          >
            <div className="form-grid">
              <Field label="Original delivery">
                <select name="original" required>
                  <option value="">Select collection</option>
                  {rows
                    .filter((r) => r.kind === "milk")
                    .slice(-100)
                    .map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.data.date} ·{" "}
                        {rows.find((f) => f.id === r.data.farmer)?.data.name} ·{" "}
                        {r.data.quantity / 1000} L · {r.id.slice(0, 8)}
                      </option>
                    ))}
                </select>
              </Field>
              <Field label="Correct quantity (L)">
                <input name="quantity" inputMode="decimal" required />
              </Field>
              <Field label="Adjustment date">
                <input
                  name="billingDate"
                  type="date"
                  defaultValue={day(new Date())}
                  required
                />
              </Field>
              <Field label="Correction reason">
                <input name="reason" required />
              </Field>
            </div>
            <button>Reverse and replace</button>
          </SubmitForm>
        </Card>
      )}
      {identity.role === "owner" && (
        <>
          <Card>
            <h2>Encrypted dairy backup</h2>
            <p>
              Full data exports use the installation encryption key. Keep that
              key separately for recovery. Reports are available on the Reports
              screen.
            </p>
            <button
              onClick={() =>
                void api("/backup", identity)
                  .then((b) => {
                    download("dairysync-backup.json", b);
                    notify("Encrypted backup downloaded");
                  })
                  .catch((e) => notify(e.message))
              }
            >
              Download full backup
            </button>
            <Field label="Restore backup">
              <input
                type="file"
                accept=".json"
                onChange={async (e) => {
                  try {
                    const file = e.target.files?.[0];
                    if (
                      !file ||
                      file.size > 8_000_000 ||
                      !file.name.endsWith(".json")
                    )
                      throw new Error("Choose a JSON backup smaller than 8 MB");
                    const b = JSON.parse(await file.text());
                    setBackup(b);
                    setRestorePreview(
                      await api("/restore", identity, {
                        backup: b,
                        commit: false,
                      }),
                    );
                  } catch (e) {
                    notify((e as Error).message);
                  }
                }}
              />
            </Field>
            {restorePreview && (
              <>
                <p>
                  {restorePreview.missing} missing records ·{" "}
                  {restorePreview.identical} matching records
                </p>
                <button
                  onClick={async () => {
                    try {
                      await api("/restore", identity, { backup, commit: true });
                      await pull(db, identity);
                      await refresh();
                      setRestorePreview(null);
                      notify("Backup restored");
                    } catch (e) {
                      notify((e as Error).message);
                    }
                  }}
                >
                  Restore missing records
                </button>
              </>
            )}
          </Card>
          <Card>
            <h2>Add dairy member</h2>
            <SubmitForm
              onSubmit={async (f) => {
                await api("/members", identity, {
                  email: val(f, "email"),
                  password: val(f, "password") || undefined,
                  role: val(f, "role"),
                });
                notify("Member added");
              }}
            >
              <div className="form-grid">
                <Field label="Email">
                  <input name="email" type="email" required />
                </Field>
                <Field label="Initial password · new accounts">
                  <input name="password" type="password" minLength={12} />
                </Field>
                <Field label="Role">
                  <select name="role">
                    <option>operator</option>
                    <option>accountant</option>
                    <option>owner</option>
                  </select>
                </Field>
              </div>
              <button>Add member</button>
            </SubmitForm>
          </Card>
        </>
      )}
      <Card>
        <h2>Hardware capabilities</h2>
        <p>Manual entry and browser printing are available.</p>
        <p>
          Serial {"serial" in navigator ? "available" : "unavailable"} ·
          Bluetooth {"bluetooth" in navigator ? "available" : "unavailable"} ·
          USB {"usb" in navigator ? "available" : "unavailable"}
        </p>
        <p>
          Device-specific adapters require implementation and physical
          verification.
        </p>
      </Card>
    </>
  );
}
