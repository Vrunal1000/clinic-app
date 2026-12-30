import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

const port = process.env.E2E_PORT ?? "3000";
const staff = `http://app.localhost:${port}`;
const clinic = `http://dr-deshmukh.localhost:${port}`;
const custom = `http://deshmukh.example.test:${port}`;

async function checkAccessibility(page: Page) {
  const result = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
  expect(result.violations).toEqual([]);
}

test("both public hosts resolve to one trilingual, searchable clinic", async ({ page }) => {
  await page.goto("/?src=qr");
  const name = await page.getByRole("heading", { level: 1 }).innerText();
  expect(name).toMatch(/Deshmukh/i);
  await expect(page.getByText(/demo/i).first()).toBeVisible();
  await expect(page.locator("#doctors article")).toHaveCount(2);
  await expect(page.locator("tbody tr")).toHaveCount(15);
  await expect(page.getByText("Fasting blood glucose", { exact: true })).toBeVisible();
  await page.getByRole("searchbox").fill("उपाशीपोटी");
  await expect(page.getByText("Fasting blood glucose", { exact: true })).toBeVisible();
  await expect(page.locator("tbody tr")).not.toHaveCount(15);
  await page.getByRole("link", { name: "मराठी" }).click();
  await expect(page.locator("html")).toHaveAttribute("lang", "mr");
  expect(new URL(page.url()).pathname).toBe("/mr");
  expect(new URL(page.url()).searchParams.get("src")).toBe("qr");
  await expect(page.getByText("उपाशीपोटी रक्तातील साखर", { exact: true })).toBeVisible();
  await page.getByRole("link", { name: "हिन्दी" }).click();
  await expect(page.locator("html")).toHaveAttribute("lang", "hi");
  expect(new URL(page.url()).pathname).toBe("/hi");
  await expect(page.getByText("खाली पेट रक्त शर्करा", { exact: true })).toBeVisible();
  await page.goto(`${custom}/en`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(name);
  await expect(page.locator("tbody tr")).toHaveCount(15);
  await checkAccessibility(page);
});

test("mobile layout fits and search has an accessible recovery path", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  for (const lang of ["en", "mr", "hi"]) {
    await page.goto(`/?lang=${lang}`);
    await page.evaluate(() => document.fonts.ready);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
    await checkAccessibility(page);
    await page.getByRole("searchbox").fill("unavailable service");
    await expect(page.locator("tbody tr")).toHaveCount(0);
    await page.locator("#rates [data-reset]").click();
    await expect(page.locator("tbody tr")).toHaveCount(15);
  }
});

test("unknown hosts, direct internal routes and wrong-host staff routes are closed", async ({ page }) => {
  for (const url of [
    `http://unpublished.localhost:${port}/`, "/site/dr-deshmukh", "/login", "/dashboard",
    `${custom}/dashboard`, `${staff}/site/dr-deshmukh`, `http://localhost:${port}/login`,
  ]) {
    expect((await page.goto(url))?.status()).toBe(404);
  }
});

test("dashboard revalidates the staff session and keeps cookies off clinic domains", async ({ page, context }) => {
  const password = process.env.DEMO_PASSWORD;
  if (!password) throw new Error("Set DEMO_PASSWORD to the seeded demo owner's password.");
  await page.goto(`${staff}/dashboard`);
  await expect(page).toHaveURL(`${staff}/login`);
  await checkAccessibility(page);
  await page.getByLabel("Email address").fill("owner@deshmukh.test");
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(`${staff}/dashboard`);
  await expect(page.getByText("owner@deshmukh.test")).toBeVisible();
  await checkAccessibility(page);
  const cookie = (await context.cookies(staff)).find((item) => item.httpOnly);
  expect(cookie).toMatchObject({ domain: "app.localhost", sameSite: "Lax" });
  expect((await context.cookies([clinic, custom])).some((item) => item.name === cookie?.name)).toBe(false);
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL(`${staff}/login`);
  await page.goto(`${staff}/dashboard`);
  await expect(page).toHaveURL(`${staff}/login`);
});
