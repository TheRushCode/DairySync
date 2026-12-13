import { test, expect, verifyRegistration } from "./auth-fixture";

test("stored HTML is text and failed commands do not persist bank details", async ({
  page,
}) => {
  let dialogs = 0;
  page.on("dialog", (d) => {
    dialogs++;
    void d.dismiss();
  });
  const email = `browser-security-${Date.now()}@example.test`;
  await page.goto("/register");
  await page.getByLabel("Email", { exact: true }).fill(email);
  await page
    .getByLabel("Password", { exact: true })
    .fill("Browser-security-2026!");
  await page.getByLabel("Dairy name").fill("Security browser test");
  await page.getByLabel("Village", { exact: true }).fill("Test");
  await page.getByRole("button", { name: "Create dairy", exact: true }).click();
  await verifyRegistration(page, email);
  await expect(
    page.getByRole("heading", { name: "Milk Collection", exact: true }),
  ).toBeVisible();
  await page.goto("/app/farmers");
  await page.getByRole("button", { name: "Add farmer" }).click();
  await page.getByLabel("code", { exact: true }).fill("SEC");
  const payload = "<img src=x onerror=alert(1)>";
  await page.getByLabel("name", { exact: true }).fill(payload);
  await page.getByLabel("village", { exact: true }).fill("Test");
  await page
    .getByLabel("Bank details · encrypted on server")
    .fill("SENSITIVE_BANK_MARKER_12345");
  await page.route("**/api/command", (route) =>
    route.fulfill({
      status: 503,
      contentType: "application/json",
      body: '{"error":"Simulated offline command"}',
    }),
  );
  await page.getByRole("button", { name: "Save farmer" }).click();
  await expect(page.getByText("Simulated offline command")).toBeVisible();
  const metadata = await page.evaluate(async () => {
    const identity = JSON.parse(sessionStorage.getItem("identity")!);
    return new Promise<string>((resolve, reject) => {
      const open = indexedDB.open(`dd-${identity.user}-${identity.dairy}`);
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const db = open.result,
          req = db.transaction("meta").objectStore("meta").getAll();
        req.onsuccess = () => {
          resolve(JSON.stringify(req.result));
          db.close();
        };
      };
    });
  });
  expect(metadata).toContain("command-sha256-");
  expect(metadata).not.toContain("SENSITIVE_BANK_MARKER");
  await page.unroute("**/api/command");
  await page.getByRole("button", { name: "Save farmer" }).click();
  await expect(page.getByText("Farmer saved", { exact: true })).toBeVisible();
  await expect(page.getByText(payload, { exact: true })).toBeVisible();
  expect(await page.locator("img[src=x]").count()).toBe(0);
  expect(dialogs).toBe(0);
});
