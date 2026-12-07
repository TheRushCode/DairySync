import { Link } from "react-router-dom";
import { day, amountText, money, paymentState } from "@dudhdairy/domain";
import { useWorkspace } from "./context";
import { Card, Heading, Stat } from "./ui";
export default function Overview() {
  const { rows, outbox, settings } = useWorkspace(),
    today = day(new Date(), settings.timezone);
  const reversed = new Set(
    rows.filter((r) => r.kind === "correction").map((r) => r.data.original),
  );
  const milk = rows.filter(
    (r) =>
      ["milk", "localMilk"].includes(r.kind) &&
      r.data.date === today &&
      !reversed.has(r.id),
  );
  return (
    <>
      <Heading title="Overview" description={"Your dairy today · " + today}>
        <Link className="button" to="/app/collect">
          + Collect milk
        </Link>
      </Heading>
      <div className="stats">
        <Card>
          <Stat
            label="Today's milk"
            value={
              amountText(
                milk.reduce((s, r) => s + r.data.quantity, 0),
                3,
              ) + " L"
            }
          />
        </Card>
        <Card>
          <Stat
            label="Milk purchase value"
            value={money(milk.reduce((s, r) => s + r.data.amount, 0))}
          />
        </Card>
        <Card>
          <Stat
            label="Farmers served"
            value={new Set(milk.map((r) => r.data.farmer)).size}
          />
        </Card>
        <Card>
          <Stat
            label="Pending / review"
            value={outbox.filter((w) => w.state !== "acknowledged").length}
          />
        </Card>
      </div>
      <div className="two-col">
        {["Cow", "Buffalo"].map((type) => (
          <Card key={type}>
            <div className="eyebrow">{type.toUpperCase()} COLLECTION</div>
            <h2>
              {amountText(
                milk
                  .filter((r) => r.data.milkType === type)
                  .reduce((s, r) => s + r.data.quantity, 0),
                3,
              )}{" "}
              <small>L</small>
            </h2>
            {["Morning", "Evening"].map((shift) => {
              const q = milk
                .filter(
                  (r) => r.data.milkType === type && r.data.shift === shift,
                )
                .reduce((s, r) => s + r.data.quantity, 0);
              return (
                <div className="shift-row" key={shift}>
                  <span>{shift}</span>
                  <strong>{amountText(q, 3)} L</strong>
                </div>
              );
            })}
          </Card>
        ))}
      </div>
      <Card>
        <Heading
          title="Ready for the next delivery"
          description="Farmer code, quantity and quality. Your counter keeps working through a connection drop."
        />
        <Link className="button" to="/app/collect">
          Open collection terminal →
        </Link>
      </Card>
      <Card>
        <h2>Settlement follow-up</h2>
        <p>
          {
            rows.filter(
              (r) =>
                r.kind === "settlement" && paymentState(rows, r) !== "Paid",
            ).length
          }{" "}
          statements awaiting full payment.
        </p>
        <Link to="/app/settlements">View settlements →</Link>
      </Card>
      <p>
        Today's figures include local entries awaiting acceptance. Reports use
        accepted ledger records.
      </p>
    </>
  );
}
