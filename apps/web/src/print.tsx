import { useTranslation } from "react-i18next";
import { money, amountText, type Entry } from "@dudhdairy/domain";
import { useWorkspace } from "./context";
export function Receipt({ row, close }: { row: Entry; close: () => void }) {
  const { t } = useTranslation(),
    { rows, settings } = useWorkspace(),
    d = row.data,
    f = rows.find((r) => r.id === d.farmer);
  const text = [
    settings.name,
    t("Milk receipt"),
    f?.data.name,
    d.date,
    t(d.shift),
    amountText(d.quantity, 3) + " L",
    t("Amount") + " " + money(d.amount),
  ].join("\n");
  return (
    <div
      className="modal"
      role="dialog"
      aria-modal="true"
      aria-label={t("Milk receipt")}
    >
      <section className="card receipt" id="print-area">
        <h2>{settings.name}</h2>
        <p>{settings.village}</p>
        <h3>{t("Milk receipt")}</h3>
        <p>
          {f?.data.code} · {f?.data.name}
        </p>
        <p>
          {d.date} · {t(d.shift)} · {t(d.milkType)}
        </p>
        <dl>
          <dt>{t("Quantity (L)")}</dt>
          <dd>{amountText(d.quantity, 3)}</dd>
          <dt>
            {t("Fat (%)")} / {t("SNF (%)")}
          </dt>
          <dd>
            {amountText(d.fat)} / {amountText(d.snf)}
          </dd>
          <dt>Rate / L</dt>
          <dd>{money(d.rate)}</dd>
          <dt>{t("Amount")}</dt>
          <dd>
            <strong>{money(d.amount)}</strong>
          </dd>
        </dl>
        <p>
          {d.method === "clr-v1"
            ? "SNF derived / estimated · CLR " + amountText(d.clr)
            : "Measured SNF"}
        </p>
        <small>
          Chart {d.chart} · {d.policy}
          <br />
          {row.kind === "localMilk"
            ? t("Saved on this device") + " · awaiting acceptance"
            : "Accepted in dairy ledger"}
          <br />
          {row.id}
        </small>
        <p>{settings.receiptFooter}</p>
        <div className="actions no-print">
          <button onClick={() => window.print()}>
            {t("Print / Save PDF")}
          </button>
          <a
            className="button secondary"
            href={"https://wa.me/?text=" + encodeURIComponent(text)}
            target="_blank"
            rel="noreferrer"
          >
            Open WhatsApp message
          </a>
          <button className="secondary" onClick={close}>
            Close
          </button>
        </div>
      </section>
    </div>
  );
}
