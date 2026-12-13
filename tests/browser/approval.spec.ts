import { test, expect } from "./auth-fixture";
import { randomUUID } from "node:crypto";
import { provision } from "../../apps/api/src/admin-cli";
import { RecordModel } from "../../apps/api/src/db";

test("suspension on reconnect preserves a queued collection through reactivation and expiry", async ({
  page,
  context,
  request,
}) => {
  const email = randomUUID() + "@example.test",
    password = randomUUID();
  await provision(email, password);
  const headers = { Origin: "http://localhost:4100" };
  expect(
    (
      await request.post("/api/admin/login", {
        headers,
        data: { email, password },
      })
    ).ok(),
  ).toBeTruthy();
  await page.goto("/login");
  await page.getByLabel("Email", { exact: true }).fill("khed@example.test");
  await page
    .getByLabel("Password", { exact: true })
    .fill("Synthetic-Dairy-2026!");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(
    page.getByRole("heading", { name: "Milk Collection", exact: true }),
  ).toBeVisible();
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  const identity = await page.evaluate(() =>
    JSON.parse(sessionStorage.getItem("identity")!),
  );
  const route = "/api/admin/dairies/" + identity.dairy;
  async function change(action: string) {
    const item = await (await request.get(route)).json();
    const result = await request.post(route + "/" + action, {
      headers,
      data: {
        version: item.changedAt,
        reason: action === "suspend" ? "Review requested" : "",
      },
    });
    expect(result.status()).toBe(200);
  }
  const count = () =>
    RecordModel.countDocuments({ dairy: identity.dairy, kind: "milk" });
  const before = await count();
  await page.getByLabel("Farmer", { exact: true }).fill("F002");
  await page.getByLabel("Quantity (L)").fill("2.321");
  await page.getByLabel("Fat (%)").fill("4.10");
  await page.getByLabel("SNF (%)").fill("8.50");
  await context.setOffline(true);
  await page.getByRole("button", { name: "Save collection" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await change("suspend");
  await context.setOffline(false);
  await expect(
    page.getByRole("heading", { name: "Your dairy account is suspended" }),
  ).toBeVisible();
  expect(await count()).toBe(before);
  await change("reactivate");
  await page.getByRole("button", { name: "Refresh status" }).click();
  await expect.poll(count, { timeout: 20000 }).toBe(before + 1);
  await page.getByRole("button", { name: "Sync", exact: true }).click();
  await expect(
    page.getByText("All entries synced", { exact: true }),
  ).toBeVisible();
  expect(await count()).toBe(before + 1);
  await context.setOffline(true);
  await page.clock.setFixedTime(new Date(Date.parse(identity.expires) + 1000));
  await page.reload();
  await expect(
    page.getByRole("heading", { name: "Welcome back" }),
  ).toBeVisible();
});
