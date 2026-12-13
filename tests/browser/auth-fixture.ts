import { test as base, expect } from "@playwright/test";
import mongoose from "mongoose";
import { randomUUID } from "node:crypto";
import {
  startMockAPI,
  otpInbox,
  resetInbox,
  verifiedFixture,
} from "../auth-support";
import { register } from "../../apps/api/src/auth";
import { fixtures } from "../../apps/api/src/fixtures";
import { User } from "../../apps/api/src/db";
import { provision } from "../../apps/api/src/admin-cli";
// Playwright uses an empty test-fixture type when only worker fixtures are added.
// eslint-disable-next-line @typescript-eslint/no-empty-object-type
export const test = base.extend<{}, { authServer: void }>({
  authServer: [
    async ({ browserName: _browserName }, use) => {
      const server = await startMockAPI();
      let user = await User.findOne({ email: "khed@example.test" });
      if (!user) {
        const c = await register(
          {
            email: "khed@example.test",
            password: "Synthetic-Dairy-2026!",
            device: randomUUID(),
            name: "Synthetic khed Dairy",
            village: "khed",
          },
          true,
        );
        await fixtures(c, "2026-12-06");
        user = await User.findById(c.user);
      }
      await verifiedFixture(user!.id);
      await use();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await mongoose.disconnect();
    },
    { scope: "worker", auto: true },
  ],
});
export { expect, otpInbox, resetInbox };
export async function verifyRegistration(
  page: import("@playwright/test").Page,
  email: string,
) {
  await expect(
    page.getByRole("heading", { name: "Verify your email address" }),
  ).toBeVisible();
  const code = otpInbox.get(email)!;
  for (let i = 0; i < 6; i++)
    await page.getByLabel(`Digit ${i + 1}`, { exact: true }).fill(code[i]);
  await page.getByRole("button", { name: "Verify Email", exact: true }).click();
  await approveRegistration(page, email);
}
export async function approveRegistration(
  page: import("@playwright/test").Page,
  email: string,
) {
  await expect(
    page.getByRole("heading", { name: "Registration under review" }),
  ).toBeVisible();
  await page.goto("/app/collect");
  await expect(
    page.getByRole("heading", { name: "Registration under review" }),
  ).toBeVisible();
  const address = randomUUID() + "@example.test",
    secret = randomUUID();
  await provision(address, secret);
  const context = await page.context().browser()!.newContext();
  try {
    const admin = await context.newPage();
    await admin.goto("http://localhost:4100/admin/login");
    await admin.getByLabel("Administrator email").fill(address);
    await admin.getByLabel("Password").fill(secret);
    await admin.getByRole("button", { name: "Sign in" }).click();
    await admin
      .getByRole("link", { name: "Registration requests", exact: true })
      .click();
    const row = admin.locator("article").filter({ hasText: email });
    await row.getByRole("button", { name: "approve", exact: true }).click();
    await admin.getByRole("button", { name: "Confirm approve" }).click();
    await expect(
      admin.getByText("Account status updated.", { exact: true }),
    ).toBeVisible();
  } finally {
    await context.close();
  }
  await page.getByRole("button", { name: "Refresh status" }).click();
}
