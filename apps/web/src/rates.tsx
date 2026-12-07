import { useState } from "react";
import {
  chartSchema,
  price,
  scaled,
  money,
  type Entry,
} from "@dudhdairy/domain";
import { useWorkspace } from "./context";
import { Card, Field, Heading, SubmitForm, val } from "./ui";
export default function Rates() {
  const { rows, act, notify, identity } = useWorkspace(),
    [edit, setEdit] = useState<Entry | null>(null),
    [mode, setMode] = useState("FORMULA"),
    [preview, setPreview] = useState(""),
    [value, setValue] = useState<any>(null);
  function read(f: FormData) {
    return chartSchema.parse({
      name: val(f, "name"),
      milkType: val(f, "milkType"),
      unit: "L",
      effective: new Date(val(f, "effective")).toISOString(),
      pricing:
        mode === "FORMULA"
          ? {
              mode,
              base: scaled(val(f, "base"), 2),
              fatCoefficient: scaled(val(f, "fatCoefficient"), 2),
              snfCoefficient: scaled(val(f, "snfCoefficient"), 2),
            }
          : {
              mode,
              cells: val(f, "cells")
                .trim()
                .split("\n")
                .map((line) => {
                  const [fat, snf, rate] = line.split(",").map((s) => s.trim());
                  return {
                    fat: scaled(fat, 2),
                    snf: scaled(snf, 2),
                    rate: scaled(rate, 2),
                  };
                }),
            },
    });
  }
  return (
    <>
      <Heading
        title="Rate Charts"
        description="Published versions stay attached to their original deliveries."
      />
      <div className="two-col">
        <Card>
          <h2>{edit ? "Edit draft" : "Create a draft"}</h2>
          {identity.role === "owner" ? (
            <SubmitForm
              key={edit?.id || "new"}
              onSubmit={async (f) => {
                const v = read(f);
                if (!value || JSON.stringify(v) !== JSON.stringify(value))
                  throw new Error(
                    "Preview these rates before saving the draft",
                  );
                await act({
                  type: "draft",
                  ...(edit ? { id: edit.id, revision: edit.seq } : {}),
                  value: v,
                });
                setEdit(null);
                setValue(null);
                notify("Draft saved");
              }}
            >
              <Field label="Chart name">
                <input name="name" required defaultValue={edit?.data.name} />
              </Field>
              <div className="form-grid">
                <Field label="Milk">
                  <select name="milkType" defaultValue={edit?.data.milkType}>
                    <option>Cow</option>
                    <option>Buffalo</option>
                  </select>
                </Field>
                <Field label="Effective time · device timezone">
                  <input
                    type="datetime-local"
                    name="effective"
                    required
                    defaultValue={
                      edit ? edit.data.effective.slice(0, 16) : undefined
                    }
                  />
                </Field>
              </div>
              <Field label="Pricing mode">
                <select
                  value={mode}
                  onChange={(e) => {
                    setMode(e.target.value);
                    setValue(null);
                  }}
                >
                  <option>FORMULA</option>
                  <option>MATRIX</option>
                </select>
              </Field>
              {mode === "FORMULA" ? (
                <>
                  <p>₹ base + ₹ per Fat point × Fat + ₹ per SNF point × SNF</p>
                  <div className="form-grid">
                    {["base", "fatCoefficient", "snfCoefficient"].map((k) => (
                      <Field label={k + " ₹"} key={k}>
                        <input
                          name={k}
                          inputMode="decimal"
                          defaultValue={(
                            (edit?.data.pricing[k] || 0) / 100
                          ).toFixed(2)}
                          required
                        />
                      </Field>
                    ))}
                  </div>
                </>
              ) : (
                <Field label="Exact matrix cells · Fat,SNF,₹ rate per L">
                  <textarea
                    name="cells"
                    rows={7}
                    placeholder={"4.10,8.50,37.50"}
                    defaultValue={edit?.data.pricing.cells
                      ?.map((c: any) =>
                        [c.fat / 100, c.snf / 100, c.rate / 100].join(","),
                      )
                      .join("\n")}
                    required
                  />
                </Field>
              )}
              <div className="form-grid">
                <Field label="Preview Fat">
                  <input name="previewFat" defaultValue="4.10" />
                </Field>
                <Field label="Preview SNF">
                  <input name="previewSnf" defaultValue="8.50" />
                </Field>
              </div>
              <button
                type="button"
                className="secondary"
                onClick={(e) => {
                  try {
                    const f = new FormData(e.currentTarget.form!),
                      v = read(f);
                    const p = price(v, {
                      quantity: 1000,
                      unit: "L",
                      fat: scaled(val(f, "previewFat"), 2),
                      snf: scaled(val(f, "previewSnf"), 2),
                      clr: null,
                      method: "measured",
                    });
                    setValue(v);
                    setPreview(money(p.rate) + " per litre");
                  } catch (e) {
                    setValue(null);
                    setPreview(
                      e instanceof Error ? e.message : "Invalid chart",
                    );
                  }
                }}
              >
                Preview calculation
              </button>
              <p role="status">{preview}</p>
              <button disabled={!value}>Save draft</button>
            </SubmitForm>
          ) : (
            <p>Owners manage rate charts.</p>
          )}
        </Card>
        <div>
          {rows
            .filter((r) => ["chart", "draft"].includes(r.kind))
            .sort((a, b) => b.seq - a.seq)
            .map((r) => (
              <Card key={r.id}>
                <span className="badge">
                  {r.kind === "chart"
                    ? "Published"
                    : r.data.published
                      ? "Published draft"
                      : "Draft"}
                </span>
                <h3>{r.data.name}</h3>
                <p>
                  {r.data.milkType} · {r.data.pricing.mode} · ₹ / L
                </p>
                <p>{new Date(r.data.effective).toLocaleString()}</p>
                <small>{r.id}</small>
                {r.kind === "draft" &&
                  !r.data.published &&
                  identity.role === "owner" && (
                    <div className="actions">
                      <button
                        className="secondary"
                        onClick={() => {
                          setEdit(r);
                          setMode(r.data.pricing.mode);
                        }}
                      >
                        Edit draft
                      </button>
                      <button
                        onClick={() => {
                          if (confirm("Publish this immutable version?"))
                            void act({
                              type: "publish",
                              draft: r.id,
                              revision: r.seq,
                            })
                              .then(() => notify("Rate version published"))
                              .catch((e) => notify(e.message));
                        }}
                      >
                        Publish
                      </button>
                    </div>
                  )}
              </Card>
            ))}
        </div>
      </div>
    </>
  );
}
