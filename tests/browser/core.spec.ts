import { test, expect } from "@playwright/test";
import { mkdir } from "node:fs/promises";
test("collection survives offline reload, syncs once and prints Devanagari", async ({
  page,
  context,
}) => {
  const errors: string[] = [];
  page.on("dialog", (dialog) => void dialog.accept());
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/login");
  await page.getByLabel("Email", { exact: true }).fill("khed@example.test");
  await page
    .getByLabel("Password", { exact: true })
    .fill("Synthetic-Dairy-2026!");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Milk Collection", exact: true }),
  ).toBeVisible();
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await page.reload();
  await expect(
    page.getByRole("heading", { name: "Milk Collection", exact: true }),
  ).toBeVisible();
  await page.getByLabel("Farmer", { exact: true }).fill("F002");
  await page.getByLabel("Quantity (L)", { exact: true }).fill("2.125");
  await page.getByLabel("Fat (%)", { exact: true }).fill("4.10");
  await page.getByLabel("SNF (%)", { exact: true }).fill("8.50");
  await mkdir("test-results/evidence", { recursive: true });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.screenshot({
    path: "test-results/evidence/collection-desktop.png",
    fullPage: true,
  });
  await context.setOffline(true);
  const started = Date.now();
  await page.getByRole("button", { name: "Save collection" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  console.log("Offline save to visible receipt ms", Date.now() - started);
  await page.getByRole("button", { name: "Close", exact: true }).click();
  await page.reload();
  await expect(
    page.getByRole("heading", { name: "Milk Collection", exact: true }),
  ).toBeVisible();
  await expect(page.getByText("Local · pending").first()).toBeVisible();
  await context.setOffline(false);
  await page.getByRole("button", { name: "Sync", exact: true }).click();
  await expect(
    page.getByText("All entries synced", { exact: true }),
  ).toBeVisible({ timeout: 30000 });
  await page.getByRole("button", { name: "View", exact: true }).first().click();
  await page.getByLabel("Language", { exact: true }).selectOption("mr");
  await expect(
    page.getByRole("heading", { name: "दूध पावती", exact: true }),
  ).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  await page.pdf({
    path: "test-results/evidence/marathi-receipt.pdf",
    format: "A4",
  });
  await page.screenshot({ path: "test-results/evidence/marathi-receipt.png" });
  await page.getByRole("button", { name: "Close", exact: true }).click();
  await page.getByLabel("Language", { exact: true }).selectOption("hi");
  await page.getByRole("button", { name: "View", exact: true }).first().click();
  await expect(
    page.getByRole("heading", { name: "दूध रसीद", exact: true }),
  ).toBeVisible();
  await page.pdf({
    path: "test-results/evidence/hindi-receipt.pdf",
    format: "A4",
  });
  await page.getByRole("button", { name: "Close", exact: true }).click();
  await page.getByLabel("Language", { exact: true }).selectOption("en");
  for (const width of [360, 390, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBeTruthy();
    await page.screenshot({
      path: "test-results/evidence/width-" + width + ".png",
      fullPage: true,
    });
  }
  await page.getByLabel("Theme", { exact: true }).selectOption("dark");
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.screenshot({
    path: "test-results/evidence/dark.png",
    fullPage: true,
  });
  await page.getByLabel("Theme", { exact: true }).selectOption("system");
  await page.goto("/app/reports");
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export XLSX" }).click();
  const file = await download;
  await file.saveAs("test-results/evidence/report.xlsx");
  expect(errors).toEqual([]);
});
test("storage failure cannot display a successful receipt", async ({
  page,
}) => {
  await page.goto("/login");
  await page.getByLabel("Email", { exact: true }).fill("khed@example.test");
  await page
    .getByLabel("Password", { exact: true })
    .fill("Synthetic-Dairy-2026!");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Milk Collection", exact: true }),
  ).toBeVisible();
  await page.getByLabel("Farmer", { exact: true }).fill("F003");
  await page.getByLabel("Quantity (L)", { exact: true }).fill("3.111");
  await page.getByLabel("Fat (%)", { exact: true }).fill("4.10");
  await page.getByLabel("SNF (%)", { exact: true }).fill("8.50");
  await page.evaluate(() => {
    const original = IDBObjectStore.prototype.add;
    IDBObjectStore.prototype.add = function (
      ...args: Parameters<typeof original>
    ) {
      if (this.name === "outbox")
        throw new DOMException("Simulated quota failure", "QuotaExceededError");
      return original.apply(this, args);
    };
  });
  await page.getByRole("button", { name: "Save collection" }).click();
  await expect(page.getByRole("alert")).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByText("3.111 L", { exact: true })).toHaveCount(0);
});
test("pending export restores a missing local collection atomically", async ({
  page,
  context,
}) => {
  page.on("dialog", (d) => void d.accept());
  await page.goto("/login");
  await page.getByLabel("Email", { exact: true }).fill("khed@example.test");
  await page
    .getByLabel("Password", { exact: true })
    .fill("Synthetic-Dairy-2026!");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Milk Collection", exact: true }),
  ).toBeVisible();
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await context.setOffline(true);
  await page.getByLabel("Farmer", { exact: true }).fill("F004");
  await page.getByLabel("Quantity (L)", { exact: true }).fill("3.222");
  await page.getByLabel("Fat (%)", { exact: true }).fill("4.10");
  await page.getByLabel("SNF (%)", { exact: true }).fill("8.50");
  await page.getByRole("button", { name: "Save collection" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.getByRole("button", { name: "Close", exact: true }).click();
  await page.getByRole("link", { name: "Settings", exact: true }).click();
  const pending = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export pending work" }).click();
  const file = await pending;
  const path = "test-results/evidence/pending-recovery.json";
  await file.saveAs(path);
  const { readFile } = await import("node:fs/promises");
  const backup = JSON.parse(await readFile(path, "utf8"));
  const key = backup.outbox.find((w: any) => w.state === "pending").key;
  await page.evaluate(
    async ({ user, dairy, key }) => {
      await new Promise<void>((resolve, reject) => {
        const request = indexedDB.open("dd-" + user + "-" + dairy);
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const db = request.result,
            tx = db.transaction(["rows", "projections", "outbox"], "readwrite");
          tx.objectStore("rows").delete(key);
          tx.objectStore("projections").delete(key);
          tx.objectStore("outbox").delete(key);
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
          tx.onerror = () => reject(tx.error);
        };
      });
    },
    { user: backup.user, dairy: backup.dairy, key },
  );
  await page.getByLabel("Recover pending-work export").setInputFiles(path);
  await expect(
    page.getByText("Pending entries recovered", { exact: true }),
  ).toBeVisible();
  await page
    .getByRole("link", { name: "Milk Collection", exact: true })
    .click();
  await expect(page.getByText("3.222 L", { exact: true })).toBeVisible();
  await context.setOffline(false);
  await page.getByRole("button", { name: "Sync", exact: true }).click();
  await expect(
    page.getByText("All entries synced", { exact: true }),
  ).toBeVisible({ timeout: 30000 });
});
