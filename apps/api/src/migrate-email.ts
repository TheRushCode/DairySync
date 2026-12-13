import mongoose from "mongoose";
import { emailSchema } from "@dairysync/domain";
import { connect, User } from "./db";
export async function migrateEmailVerification(apply = false) {
  const users = await User.collection
    .find(
      {},
      {
        projection: {
          _id: 1,
          email: 1,
          isEmailVerified: 1,
          emailVerifiedAt: 1,
          passwordChangedAt: 1,
        },
      },
    )
    .toArray();
  const invalid = users.filter((u) => !emailSchema.safeParse(u.email).success);
  const normalized = new Map<string, number>();
  for (const u of users) {
    const parsed = emailSchema.safeParse(u.email);
    if (parsed.success)
      normalized.set(parsed.data, (normalized.get(parsed.data) || 0) + 1);
  }
  const duplicates = [...normalized.values()].filter((n) => n > 1).length;
  const missing = users.filter((u) => u.isEmailVerified === undefined).length;
  if (apply) {
    for (const u of users) {
      const parsed = emailSchema.safeParse(u.email);
      if (
        parsed.success &&
        parsed.data !== u.email &&
        normalized.get(parsed.data) === 1
      ) {
        await User.collection.updateOne(
          { _id: u._id, email: u.email },
          { $set: { email: parsed.data } },
        );
      }
    }
    // Raw collection avoids Mongoose defaults masking legacy missing fields.
    await User.collection.updateMany(
      { isEmailVerified: { $exists: false } },
      { $set: { isEmailVerified: false } },
    );
    await User.collection.updateMany(
      { emailVerifiedAt: { $exists: false } },
      { $set: { emailVerifiedAt: null } },
    );
    await User.collection.updateMany(
      { passwordChangedAt: { $exists: false } },
      { $set: { passwordChangedAt: null } },
    );
  }
  return {
    mode: apply ? "apply" : "dry-run",
    total: users.length,
    missingVerification: missing,
    invalidEmailCount: invalid.length,
    normalizedCollisionGroups: duplicates,
  };
}
if (process.argv[1]?.endsWith("migrate-email.ts")) {
  try {
    await connect(process.argv.includes("--apply"));
    console.log(
      JSON.stringify(
        await migrateEmailVerification(process.argv.includes("--apply")),
      ),
    );
  } catch {
    console.error("Email migration failed. Check database configuration.");
    process.exitCode = 1;
  } finally {
    await mongoose.disconnect();
  }
}
