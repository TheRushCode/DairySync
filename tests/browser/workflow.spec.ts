import { test, expect, verifyRegistration } from "./auth-fixture";
test("new dairy setup through collection, advance, settlement and partial payment", async ({
  page,
}) => {
  page.on("dialog", (d) => void d.accept());
  const email = "ui-" + Date.now() + "@example.test";
  await page.goto("/register");
  await page.getByLabel("Email", { exact: true }).fill(email);
  await page.getByLabel("Password", { exact: true }).fill("Synthetic-ui-2026!");
  await page.getByLabel("Dairy name").fill("Browser test dairy");
  await page.getByLabel("Village", { exact: true }).fill("Synthetic village");
  await page.getByRole("button", { name: "Create dairy", exact: true }).click();
  await verifyRegistration(page, email);
  await expect(
    page.getByRole("heading", { name: "Milk Collection", exact: true }),
  ).toBeVisible();
  await page.goto("/app/farmers");
  await page.getByRole("button", { name: "Add farmer" }).click();
  await page.getByLabel("code", { exact: true }).fill("T1");
  await page.getByLabel("name", { exact: true }).fill("Test Farmer");
  await page.getByLabel("village", { exact: true }).fill("Test Village");
  await page.getByRole("button", { name: "Save farmer", exact: true }).click();
  await expect(page.getByText("Farmer saved", { exact: true })).toBeVisible();
  await page.goto("/app/rates");
  await page.getByLabel("Chart name").fill("Test Cow v1");
  await page.getByLabel("Effective time").fill("2020-01-01T00:00");
  await page.getByLabel("base ₹", { exact: true }).fill("30.00");
  await page.getByRole("button", { name: "Preview calculation" }).click();
  await page.getByRole("button", { name: "Save draft" }).click();
  await expect(page.getByText("Draft saved", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Publish", exact: true }).click();
  await expect(
    page.getByText("Rate version published", { exact: true }),
  ).toBeVisible();
  await page.goto("/app/collect");
  await page.getByLabel("Farmer", { exact: true }).fill("T1");
  await page.getByLabel("Farmer", { exact: true }).press("Enter");
  await expect(page.getByLabel("Quantity (L)", { exact: true })).toBeFocused();
  await page.getByLabel("Quantity (L)", { exact: true }).fill("10");
  await page.getByLabel("Fat (%)", { exact: true }).fill("4.00");
  await page.getByLabel("SNF (%)", { exact: true }).fill("8.50");
  await page.getByRole("button", { name: "Save collection" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.getByRole("button", { name: "Close", exact: true }).click();
  await page.getByRole("button", { name: "Sync", exact: true }).click();
  await expect(
    page.getByText("All entries synced", { exact: true }),
  ).toBeVisible({ timeout: 30000 });
  await page.goto("/app/charges");
  await page
    .getByLabel("Farmer", { exact: true })
    .selectOption({ label: "T1 · Test Farmer" });
  await page.getByLabel("Amount ₹", { exact: true }).fill("50");
  await page.getByLabel("Reference / reason").fill("UI test advance");
  await page.getByRole("button", { name: "Post transaction" }).click();
  await expect(page.getByText("Journal posted", { exact: true })).toBeVisible();
  await page.goto("/app/settlements");
  await page
    .getByLabel("Farmer", { exact: true })
    .selectOption({ label: "T1 · Test Farmer" });
  // Explicit period ends today so the same-day payment is valid.
  const today = await page.evaluate(() =>
    new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Kolkata",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date()),
  );
  await page.getByLabel("Through · inclusive").fill(today);
  await page.getByRole("button", { name: "Preview settlement" }).click();
  await expect(page.getByText("Draft preview", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Finalize statement" }).click();
  await expect(
    page.getByText("Settlement finalized", { exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Record payment", exact: true })
    .click();
  await page.getByLabel("Amount ₹", { exact: true }).fill("100");
  await page.getByLabel("Unique payment reference").fill("UI-" + Date.now());
  await page.getByRole("button", { name: "Record actual payment" }).click();
  await expect(page.getByText("Partially paid", { exact: true })).toBeVisible();
  await page.goto("/app/settings");
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download full backup" }).click();
  await expect((await download).suggestedFilename()).toBe(
    "dairysync-backup.json",
  );
});
