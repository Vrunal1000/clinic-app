import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

// Requires a freshly reset local database: npx supabase db reset
const SITE = "http://demo.localhost:3000";
const PASSWORD = "demo-password-123";
const stamp = Date.now();

async function login(page: Page, email = "owner@demo.test") {
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("heading", { name: "Overview" })).toBeVisible();
}

const accept = (page: Page) => page.on("dialog", (d) => d.accept());

async function pdf(page: Page, link: string, file: string) {
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("link", { name: link }).first().click()]);
  await download.saveAs(`test-results/pdf/${file}`);
  const { readFile } = await import("node:fs/promises");
  const bytes = await readFile(`test-results/pdf/${file}`);
  expect(bytes.subarray(0, 5).toString()).toBe("%PDF-");
  expect(bytes.length).toBeGreaterThan(8_000);
}

for (const [locale, service] of [["en", "First consultation"], ["mr", "पहिली सल्लामसलत"], ["hi", "पहला परामर्श"]]) {
  test(`public site in ${locale}: rates, filters and accessibility`, async ({ page }) => {
    await page.goto(`${SITE}/${locale}`);
    await expect(page.locator("html")).toHaveAttribute("lang", locale);
    await expect(page.getByText(service)).toBeVisible();
    await page.getByRole("searchbox").fill("CBC");
    await expect(page.locator("#rates tbody tr")).toHaveCount(1);
    await page.getByRole("searchbox").fill("");
    await expect(page.locator("#rights ol li")).toHaveCount(11);
    await expect(page.getByText("DEMO-1001")).toBeVisible();
    const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"]).analyze();
    expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(", ")}`)).toEqual([]);
  });
}

test("public site fits a small phone", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto(`${SITE}/mr`);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await page.screenshot({ path: "test-results/mobile-mr.png" });
});

test("unknown hosts, internal paths and signed-out visits are refused", async ({ page, request }) => {
  expect((await page.goto("http://nobody.localhost:3000/en"))?.status()).toBe(404);
  expect((await page.goto(`${SITE}/dashboard/t/demo`))?.status()).toBe(404);
  await page.goto("/t/demo/bills");
  await expect(page).toHaveURL(/\/login$/);
  expect((await request.get("http://localhost:3000/api/cron/purge")).status()).toBe(401);
});

test("appointment request reaches the dashboard and keeps input on error", async ({ page }) => {
  await page.goto(`${SITE}/en`);
  await page.getByLabel("Your name").fill(`Patient ${stamp}`);
  await page.getByLabel(/Mobile number/).fill("1234567890");
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Send request" }).click();
  await expect(page.locator("form").getByRole("alert")).toBeVisible();
  await expect(page.getByLabel("Your name")).toHaveValue(`Patient ${stamp}`);
  await page.getByLabel(/Mobile number/).fill("98765 43210");
  await page.getByRole("button", { name: "Send request" }).click();
  await expect(page.getByText("Your request has been sent.")).toBeVisible();
  await expect(page.getByRole("link", { name: "Continue on WhatsApp" })).toHaveAttribute("href", /^https:\/\/wa\.me\/910000000000\?text=/);
  await login(page);
  await page.getByRole("link", { name: "Appointments" }).click();
  await expect(page.getByText(`Patient ${stamp}`)).toBeVisible();
});

test("bills are capped, additional charges need consent, and PDFs download", async ({ page }) => {
  accept(page);
  await login(page);

  await page.goto("/t/demo/estimates");
  await page.getByLabel("Patient name").fill(`Billing ${stamp}`);
  await page.getByLabel(/additional charge needed/).fill("Extra suturing after complication");
  await page.getByRole("button", { name: "Start estimate" }).click();
  await page.getByLabel("Item").fill(`Suturing ${stamp}`);
  await page.getByLabel("Price in rupees").fill("800");
  await page.getByRole("button", { name: "Add item" }).click();
  await page.getByRole("button", { name: "Issue estimate" }).click();
  await expect(page.getByRole("heading", { name: /^Estimate \d+$/ })).toBeVisible();
  await pdf(page, "Download PDF", "estimate.pdf");
  await page.getByRole("button", { name: "Save decision" }).click();
  await expect(page.getByText(/Consent given by/)).toBeVisible();

  await page.goto("/t/demo/bills");
  await page.getByLabel("Patient name").fill(`Billing ${stamp}`);
  await page.getByRole("button", { name: "Start bill" }).click();
  await expect(page.getByRole("heading", { name: "Draft bill" })).toBeVisible();
  const listed = page.locator("section", { hasText: "Add a listed service" });
  await listed.getByLabel("Lower price, optional").fill("500.01");
  await listed.getByRole("button", { name: "Add service" }).click();
  await expect(listed.getByRole("alert")).toHaveText("Price exceeds the displayed rate");
  await listed.getByLabel("Lower price, optional").fill("");
  await listed.getByRole("button", { name: "Add service" }).click();
  await expect(page.locator("tbody tr")).toHaveCount(1);
  await page.getByText("Add an additional charge from an estimate").click();
  await page.getByLabel("Consented item").selectOption({ label: `Estimate 1, Billing ${stamp}: Suturing ${stamp} (₹800, up to 1)` });
  await page.getByRole("button", { name: "Add charge", exact: true }).click();
  await expect(page.locator("tbody tr")).toHaveCount(2);
  await page.getByRole("button", { name: "Finalise bill" }).click();
  await expect(page.getByRole("heading", { name: /^Bill \d+$/ })).toBeVisible();
  await expect(page.locator("dl")).toContainText("₹1,300");
  await pdf(page, "Download A4 PDF", "bill-a4.pdf");
  await pdf(page, "Download thermal PDF", "bill-thermal.pdf");
});

test("published rates reach the website and posters go stale", async ({ page }) => {
  accept(page);
  await login(page);
  await page.goto("/t/demo/rates");
  const add = page.locator("form", { has: page.getByRole("button", { name: "Add rate" }) });
  await add.getByLabel("Code").fill("ECG-1");
  await add.getByLabel("Name in English").fill("ECG test");
  await add.getByLabel("Rate in rupees").fill("400");
  await add.getByRole("button", { name: "Add rate" }).click();
  await expect(page.getByText("1 rates need a Marathi or Hindi name")).toBeVisible();
  const row = page.locator("li", { hasText: "ECG test" });
  await row.getByText("Edit").click();
  await row.getByLabel("Name in Marathi").fill("ईसीजी तपासणी");
  await row.getByLabel("Name in Hindi").fill("ईसीजी जाँच");
  await row.getByRole("button", { name: "Save rate" }).click();
  await page.getByRole("button", { name: "Publish rates" }).click();
  await expect(page.getByText("Version 2 is live.", { exact: false }).first()).toBeVisible();
  await page.goto(`${SITE}/mr`);
  await expect(page.getByText("ईसीजी तपासणी")).toBeVisible();
  await page.goto("/t/demo/posters");
  await expect(page.getByText("Print and display the poster for version 2.")).toBeVisible();
  await pdf(page, "Download A3 PDF", "rates-a3.pdf");
  await pdf(page, "Download A4 PDF", "rates-a4.pdf");
  await page.goto("/print/demo/poster/rights?format=a3");
  await page.screenshot({ path: "test-results/rights-poster.png", fullPage: true });
});

test("certificate upload checks the file and appears publicly", async ({ page }) => {
  await login(page);
  await page.goto("/t/demo/registration");
  await page.getByLabel("Certificate").setInputFiles({ name: "fake.pdf", mimeType: "application/pdf", buffer: Buffer.from("<script>alert(1)</script>") });
  await page.getByRole("button", { name: "Save registration" }).click();
  await expect(page.getByText("Upload the certificate as a PDF, PNG or JPEG.")).toBeVisible();
  await page.getByLabel("Certificate").setInputFiles({ name: "c.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4\n%%EOF") });
  await page.getByRole("button", { name: "Save registration" }).click();
  await expect(page.getByText("Registration saved.")).toBeVisible();
  await page.goto(`${SITE}/en`);
  const href = await page.getByRole("link", { name: "View certificate" }).getAttribute("href");
  expect((await page.request.get(href!)).headers()["content-type"]).toContain("application/pdf");
});

test("receptionists cannot manage rates, staff or domains", async ({ page }) => {
  await login(page, "desk@demo.test");
  await page.goto("/t/demo/rates");
  await expect(page.getByRole("button", { name: "Add rate" })).toHaveCount(0);
  await page.goto("/t/demo/settings");
  await expect(page.getByText("Only an owner can manage staff and domains.")).toBeVisible();
});

test("a new clinic signs up, confirms email and cannot see another clinic", async ({ page, request }) => {
  const email = `new-${stamp}@demo.test`;
  await page.goto("/signup");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill("abcdefgh");
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByText("Password needs a capital letter, a number, a special character.")).toBeVisible();
  await page.getByLabel("Password").fill("Aa1!xy");
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByText(/Check your email/)).toBeVisible();
  let link = "";
  await expect.poll(async () => {
    const found = await (await request.get(`http://127.0.0.1:54324/api/v1/search?query=to:${email}`)).json();
    if (!found.messages?.length) return "";
    const mail = await (await request.get(`http://127.0.0.1:54324/api/v1/message/${found.messages[0].ID}`)).json();
    link = /href="([^"]+)"/.exec(mail.HTML)?.[1].replaceAll("&amp;", "&") ?? "";
    return link;
  }, { timeout: 20_000 }).toContain("/verify");
  await page.goto(link);
  await expect(page.getByRole("heading", { name: "Set up your establishment" })).toBeVisible();
  await page.getByLabel("Name in English").fill("New Hospital");
  await page.getByLabel("Web address").fill(`new-${stamp}`);
  await page.getByLabel("Type of establishment").selectOption("hospital:hospital");
  await page.getByLabel("In-patient beds").fill("40");
  await page.getByLabel("Allopathy").check();
  await page.getByRole("button", { name: "Create" }).click();
  await expect(page.getByText(/category IV/)).toBeVisible();
  expect((await page.goto("/t/demo"))?.status()).toBe(404);
  expect((await page.goto(`http://new-${stamp}.localhost:3000/en`))?.status()).toBe(404);
});
