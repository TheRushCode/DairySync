import mongoose from "mongoose";
import { randomUUID } from "node:crypto";
import { register, addMember } from "./auth";
import { connect, User, check } from "./db";
import { fixtures } from "./fixtures";
check(
  process.env.NODE_ENV !== "production" &&
    /^mongodb:\/\/(127\.0\.0\.1|localhost):/.test(
      process.env.MONGO_URL || "mongodb://127.0.0.1:",
    ),
  "Demo seeding is allowed only on a local development database",
);
await connect();
for (const name of ["khed", "shirur"]) {
  const email = name + "@example.test";
  if (await User.exists({ email })) {
    console.log(email + " already exists");
    continue;
  }
  const context = await register(
    {
      email,
      password: "Synthetic-Dairy-2026!",
      device: randomUUID(),
      name: "Synthetic " + name + " Dairy",
      village: name,
    },
    true,
  );
  await fixtures(context, "2026-12-06");
  await addMember(context, {
    email: "operator-" + email,
    password: "Synthetic-Dairy-2026!",
    role: "operator",
  });
  await addMember(context, {
    email: "accountant-" + email,
    password: "Synthetic-Dairy-2026!",
    role: "accountant",
  });
  console.log("Seeded " + email);
}
await mongoose.disconnect();
