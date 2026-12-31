import { expect, test } from "@playwright/test";

const port = process.env.E2E_PORT ?? "3000";

test("a Marathi callback survives locale changes and reaches staff exactly once", async ({ page }) => {
  test.skip(process.env.E2E_DISPOSABLE_DB !== "1", "Only insert requests in the disposable browser stack");
  const staff = `http://app.localhost:${port}`;
  await page.goto(`http://localhost:${port}/site/dr-deshmukh/en`);
  const form = page.locator("#appointments form");
  await form.getByLabel("Name", { exact: true }).fill("सई पाटील");
  await form.getByLabel("Indian mobile number").fill("९८७६५४३२१०");
  await form.getByLabel("Request type").selectOption("callback");
  await page.getByRole("link", { name: "मराठी" }).click();
  await expect(form.locator("[name=name]")).toHaveValue("सई पाटील");
  await form.getByRole("button").click();
  await expect(form.getByRole("alert")).toContainText("संमती");
  await form.getByRole("checkbox").check();
  const keys: string[] = [];
  await page.route("**/site/dr-deshmukh/appointments", async (route) => {
    keys.push(route.request().headers()["idempotency-key"]);
    const response = await route.fetch();
    expect(response.status()).toBe(204);
    if (keys.length === 1) await route.abort();
    else await route.fulfill({ response });
  });
  await form.getByRole("button").click();
  await expect(form.getByRole("alert")).toContainText("पुन्हा");
  await form.getByRole("button").click();
  await expect(page.locator("#appointments [role=status]")).toContainText("निश्चित झालेली नाही");
  expect(keys).toEqual([expect.any(String), keys[0]]);

  await page.goto(`${staff}/login`);
  await page.getByLabel("Email address").fill("staff@deshmukh.test");
  await page.getByLabel("Password", { exact: true }).fill(process.env.DEMO_PASSWORD!);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(`${staff}/dashboard`);
  await page.goto(`${staff}/dashboard/appointments`);
  const card = page.locator("article").filter({ hasText: "सई पाटील" });
  await expect(card).toHaveCount(1);
  await expect(card).toContainText("Callback · New");
  await expect(card.getByRole("link")).toHaveAttribute("href", "tel:+919876543210");
  await card.getByRole("combobox").selectOption("contacted");
  await card.getByRole("button").click();
  await expect(card).toContainText("Callback · Contacted");
});
