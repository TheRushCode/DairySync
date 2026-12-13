import {
  test,
  expect,
  otpInbox,
  resetInbox,
  approveRegistration,
} from "./auth-fixture";
import { User } from "../../apps/api/src/db";
test("email verification survives refresh and password recovery consumes a private link", async ({
  page,
}) => {
  const email = `email-ui-${Date.now()}@example.test`,
    password = "Email-browser-password-2026!";
  await page.goto("/register");
  await page.getByLabel("Email", { exact: true }).fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByLabel("Dairy name").fill("Email browser dairy");
  await page.getByLabel("Village", { exact: true }).fill("Synthetic");
  await page.getByRole("button", { name: "Create dairy", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Verify your email address" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: /Resend code in/ }),
  ).toBeDisabled();
  await page.reload();
  await expect(
    page.getByRole("heading", { name: "Verify your email address" }),
  ).toBeVisible();
  const code = otpInbox.get(email)!;
  await page.getByLabel("Digit 1", { exact: true }).evaluate((el, value) => {
    const data = new DataTransfer();
    data.setData("text/plain", value);
    el.dispatchEvent(
      new ClipboardEvent("paste", { clipboardData: data, bubbles: true }),
    );
  }, code);
  await expect(page.getByLabel("Digit 6", { exact: true })).toHaveValue(
    code[5],
  );
  const storage = await page.evaluate(() =>
    JSON.stringify({ ...sessionStorage }),
  );
  expect(storage).not.toContain('"otp"');
  await page.getByRole("button", { name: "Verify Email", exact: true }).click();
  await approveRegistration(page, email);
  await expect(
    page.getByRole("heading", { name: "Milk Collection", exact: true }),
  ).toBeVisible();
  // Simulate a legacy account losing its verification flag while an old
  // provisioned tab still has a session. Online sync must require sign-in.
  await User.collection.updateOne(
    { email },
    { $unset: { isEmailVerified: 1 } },
  );
  await page.reload();
  await expect(
    page.getByRole("heading", { name: "Welcome back", exact: true }),
  ).toBeVisible();
  await page.goto("/forgot-password");
  await page.getByLabel("Email", { exact: true }).fill(email);
  await page
    .getByRole("button", { name: "Send reset link", exact: true })
    .click();
  await expect(
    page.getByRole("status").filter({ hasText: "If an account exists" }),
  ).toBeVisible();
  const token = resetInbox.get(email)!;
  await page.goto(`/reset-password?token=${token}`);
  await expect(
    page.getByRole("heading", { name: "Reset your password" }),
  ).toBeVisible();
  expect(page.url()).not.toContain(token);
  expect(
    await page.evaluate(() =>
      JSON.stringify({ ...sessionStorage, ...localStorage }),
    ),
  ).not.toContain(token);
  await page
    .getByLabel("New password", { exact: true })
    .fill("New-email-browser-2026!");
  await page
    .getByLabel("Confirm password", { exact: true })
    .fill("New-email-browser-2026!");
  await page
    .getByRole("button", { name: "Show passwords", exact: true })
    .click();
  await expect(
    page.getByLabel("New password", { exact: true }),
  ).toHaveAttribute("type", "text");
  await page
    .getByRole("button", { name: "Reset password", exact: true })
    .click();
  await expect(page.getByText(/Password changed. All sessions/)).toBeVisible();
  await page.goto(`/reset-password?token=${token}`);
  await page
    .getByLabel("New password", { exact: true })
    .fill("Another-email-password-2026!");
  await page
    .getByLabel("Confirm password", { exact: true })
    .fill("Another-email-password-2026!");
  await page
    .getByRole("button", { name: "Reset password", exact: true })
    .click();
  await expect(
    page.getByText(/This reset link is invalid or expired/),
  ).toBeVisible();
});
