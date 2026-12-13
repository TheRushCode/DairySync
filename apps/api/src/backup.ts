import { z } from "zod";
import {
  check,
  transaction,
  RecordModel,
  Receipt,
  Dairy,
  Device,
  lock,
  seal,
  unseal,
  write,
  now,
  type Context,
} from "./db";
import { can } from "./operations";
export async function backup(c: Context) {
  can(c, "owner");
  return transaction(async (s) => {
    const settings = await lock(c, s);
    const rows = await RecordModel.find({ dairy: c.dairy })
      .limit(10001)
      .session(s)
      .lean();
    check(
      rows.length <= 10000,
      "Use a database snapshot for this larger dairy",
    );
    const receipts = await Receipt.find({ dairy: c.dairy })
      .limit(20001)
      .session(s)
      .lean();
    check(
      receipts.length <= 20000,
      "Use a database snapshot for this larger dairy",
    );
    const payload = seal(
      { version: 1, dairy: c.dairy, settings, rows, receipts },
      "backup:" + c.dairy,
    );
    check(
      payload.length < 7_500_000,
      "Use a database snapshot for this larger dairy",
    );
    await write(c, s, "audit", {
      operation: "backup exported",
      count: rows.length,
    });
    return { version: 1, dairy: c.dairy, created: now(), payload };
  });
}
export async function restore(c: Context, raw: unknown) {
  can(c, "owner");
  const a = z
    .object({
      commit: z.boolean(),
      backup: z.strictObject({
        version: z.literal(1),
        dairy: z.string(),
        created: z.iso.datetime(),
        payload: z.string().max(7500000),
      }),
    })
    .strict()
    .parse(raw);
  check(a.backup.dairy === c.dairy, "Backup belongs to another dairy", 403);
  const b = unseal(a.backup.payload, "backup:" + c.dairy);
  check(
    b.dairy === c.dairy &&
      b.version === 1 &&
      Array.isArray(b.rows) &&
      b.rows.length <= 10000 &&
      Array.isArray(b.receipts) &&
      b.receipts.length <= 20000,
    "Invalid backup",
  );
  return transaction(async (s) => {
    await lock(c, s);
    const missing: any[] = [];
    let identical = 0;
    for (const r of b.rows) {
      check(r.dairy === c.dairy, "Invalid tenant");
      const old = await RecordModel.findOne({ dairy: c.dairy, id: r.id })
        .session(s)
        .lean();
      if (old) {
        check(
          JSON.stringify(old.data) === JSON.stringify(r.data),
          "Existing record differs. Restore into a matching recovery database.",
          409,
        );
        identical++;
      } else missing.push(r);
    }
    if (a.commit) {
      check(
        !(await Device.exists({ dairy: c.dairy, pending: { $gt: 0 } }).session(
          s,
        )),
        "Sync pending devices first",
      );
      for (const r of missing)
        await write(
          { ...c, user: r.actor, device: r.device },
          s,
          r.kind,
          r.data,
          { id: r.id, unique: r.unique },
        );
      for (const r of b.receipts) {
        check(r.dairy === c.dairy, "Invalid receipt tenant");
        await Receipt.updateOne(
          { dairy: c.dairy, key: r.key },
          { $setOnInsert: { hash: r.hash, result: r.result } },
          { upsert: true, session: s },
        );
      }
      if (missing.some((r) => r.kind === "settings"))
        await Dairy.updateOne(
          { _id: c.dairy },
          { settings: b.settings },
          { session: s },
        );
      await write(c, s, "audit", {
        operation: "backup restored",
        count: missing.length,
      });
    }
    return { missing: missing.length, identical, committed: a.commit };
  });
}
