import mongoose from "mongoose";
import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";
import { emailSchema } from "@dairysync/domain";
import {
  AdminEvent,
  Dairy,
  Membership,
  RecordModel,
  User,
  check,
  connect,
  password,
  transaction,
} from "./db";

export async function provision(email: string, secret: string) {
  const address = emailSchema.parse(email);
  check(
    secret.length >= 16 && secret.length <= 128 && secret.trim().length >= 16,
    "Use 16–128 characters",
  );
  const existing = await User.findOne({ email: address });
  if (existing) {
    check(
      existing.platformRole === "super_admin",
      "Existing ordinary account cannot be converted",
    );
    return "Administrator already exists";
  }
  await User.create({
    _id: randomUUID(),
    email: address,
    hash: await password(secret),
    platformRole: "super_admin",
    isEmailVerified: true,
    emailVerifiedAt: new Date(),
  });
  return "Administrator created";
}

export async function migrateApprovals(cutoff: Date, apply = false) {
  check(
    Number.isFinite(cutoff.getTime()) && cutoff.getTime() <= Date.now(),
    "Provide a past ISO cutoff",
  );
  const report = { eligible: 0, updated: 0, review: [] as string[] };
  for await (const d of Dairy.find({
    status: { $exists: false },
    registeredAt: { $exists: false },
  })
    .select("_id")
    .lean()
    .cursor()) {
    const owners = await Membership.find({ dairy: d._id, role: "owner" }).limit(
      2,
    );
    const owner =
      owners.length === 1 ? await User.findById(owners[0].user) : null;
    const initial = await RecordModel.findOne({
      dairy: d._id,
      kind: "settings",
      id: "settings",
    }).select("received");
    const when = new Date(initial?.received ?? "");
    if (
      !d._id ||
      !owner?.isEmailVerified ||
      owner.platformRole ||
      !(when < cutoff) ||
      !(await RecordModel.exists({
        dairy: d._id,
        kind: { $in: ["milk", "farmer", "settlement", "payment", "chart"] },
        received: { $lt: cutoff.toISOString() },
      }))
    ) {
      report.review.push(d._id ?? "Missing identifier");
      continue;
    }
    report.eligible++;
    if (apply) {
      const changed = await transaction(async (session) => {
        const update = await Dairy.updateOne(
          {
            _id: d._id,
            status: { $exists: false },
            registeredAt: { $exists: false },
          },
          {
            $set: {
              status: "approved",
              ownerEmail: owner.email,
              registeredAt: when,
              changedAt: new Date(),
            },
          },
          { session },
        );
        if (update.modifiedCount)
          await AdminEvent.create(
            [{ dairy: d._id, action: "legacy_approved", status: "approved" }],
            { session },
          );
        return update.modifiedCount;
      });
      report.updated += changed;
    }
  }
  return report;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const mode = process.argv[2];
  try {
    check(mode === "create" || mode === "migrate", "Choose create or migrate");
    await connect(mode === "create");
    if (mode === "create")
      console.log(
        await provision(
          process.env.SUPER_ADMIN_EMAIL ?? "",
          process.env.SUPER_ADMIN_PASSWORD ?? "",
        ),
      );
    else
      console.log(
        JSON.stringify(
          await migrateApprovals(
            new Date(process.env.APPROVAL_CUTOFF ?? ""),
            process.argv.includes("--apply"),
          ),
        ),
      );
  } catch (error) {
    console.error(
      error instanceof Error && error.name === "Fault"
        ? error.message
        : "Check input and database configuration. Operation failed.",
    );
    process.exitCode = 1;
  } finally {
    await mongoose.disconnect();
  }
}
