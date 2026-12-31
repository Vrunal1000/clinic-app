import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

const staff = `http://app.localhost:${process.env.E2E_PORT ?? "3000"}`;
const base = "/api/ai/parse-and-translate-tariffs";
const rate = {
  category: "investigation", name_en: "CBC test", name_mr: "CBC रक्त तपासणी",
  name_hi: "CBC रक्त परीक्षण", standard_rate_inr: "120.50", description_en: "Sample collection included",
};
const csv = `code,category,name_en,name_mr,name_hi,price_text
LAB01,investigation,CBC test,CBC रक्त तपासणी,CBC रक्त परीक्षण,120.50`;

async function signIn(page: Page) {
  const password = process.env.DEMO_PASSWORD;
  if (!password) throw new Error("Set DEMO_PASSWORD to the seeded demo owner's password.");
  await page.goto(`${staff}/login`);
  await page.getByLabel("Email address").fill("owner@deshmukh.test");
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.getByRole("link", { name: "Manage tariffs" }).click();
}

test("the tariff workspace is private to the staff host", async ({ page }) => {
  expect((await page.goto("/dashboard/tariffs"))?.status()).toBe(404);
  await page.goto(`${staff}/dashboard/tariffs`);
  await expect(page).toHaveURL(`${staff}/login`);
});

test("map ambiguous columns, approve only eligible translations and recover an expired session", async ({ page }) => {
  let mapped = false;
  const draft = { draft_id: "new", revision: 1 };
  await page.route(`${staff}${base}**`, async (route) => {
    const request = route.request();
    const summary = { job_id: "sheet", status: mapped ? "review" : "mapping" };
    if (new URL(request.url()).pathname === base) {
      return route.fulfill({ json: {
        ...draft, version: 1, live_version: null, website_live: false, owner: false,
        warnings: ["Emergency contact missing on file"], jobs: [summary], changes: [], poster: null,
      } });
    }
    if (request.method() === "GET") {
      return route.fulfill({ json: {
        ...summary, ...draft, review_revision: mapped ? 2 : 1, headers: ["Service", "Retail", "Discount"],
        warnings: [], error: null, rows: [],
        counts: { total: 1, selected: 1, eligible: 1, unresolved: 1, excluded: 0, added: 1, updated: 0, unchanged: 0 },
      } });
    }
    if (!mapped) {
      expect(request.postDataJSON()).toEqual({
        action: "map", review_revision: 1, mapping: { name_en: "Service", price_text: "Retail" },
      });
      mapped = true;
      return route.fulfill({ json: {} });
    }
    expect(request.postDataJSON()).toEqual({ action: "approve", review_revision: 2 });
    return route.fulfill({ status: 401, json: { error: { code: "EXPIRED", message: "Session expired" } } });
  });
  await signIn(page);
  await page.getByRole("button", { name: /Resume import/ }).click();
  await expect(page.getByText(/Ask the clinic owner/).first()).toBeVisible();
  await expect(page.getByText("Tariff administrators")).toHaveCount(0);
  await page.getByLabel("English name").selectOption("Service");
  await page.getByLabel("Standard rate (₹)").selectOption("Retail");
  await page.getByRole("button", { name: "Use these columns" }).click();
  await page.getByRole("button", { name: "Approve all eligible translations" }).click();
  await expect(page.getByRole("link", { name: "Sign in again" })).toHaveAttribute("href", "/login?error=expired");
});

test("resume, correct, apply, publish and replace the poster without activating the website", async ({ page }) => {
  // Exercise the seeded login and real workspace. Intercept only the tariff service
  // so the suite never publishes changes to the shared demo or needs a provider.
  let status = "";
  let approved = false;
  let published = false;
  let active = false;
  let displayed = false;
  let retried = false;
  let conflict = true;
  let revision = 1;
  await page.route(`${staff}${base}**`, async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.slice(base.length);
    const send = (json: unknown) => route.fulfill({ json });
    const draft = { draft_id: "draft", revision };
    if (path === "" && req.method() === "GET") {
      return send({
        ...draft, version: 2, live_version: published ? 2 : 1, owner: true,
        website_live: active, warnings: ["Emergency contact missing on file"],
        jobs: status ? [{ job_id: "import", status }] : [],
        changes: status === "applied" && !published ? [{ code: "LAB01", before: null, after: rate }] : [],
        poster: published ? { version: 2, status: retried ? "ready" : "failed", displayed } : null,
      });
    }
    if (path === "" && req.method() === "POST") {
      expect(req.headers()["idempotency-key"]).toMatch(/^[0-9a-f-]{36}$/);
      expect(req.postDataBuffer()?.toString()).toContain("CBC रक्त तपासणी");
      status = "queued";
      return send({ status, job_id: "import" });
    }
    if (path === "/import" && req.method() === "GET") {
      const result = send({
        ...draft, status, job_id: "import", review_revision: approved ? 2 : 1,
        error: null, headers: [], warnings: [],
        rows: [{
          ...rate, id: "item", source_page: 1, source_text: "Sheet 1 • row 2 • CBC 120.50",
          code: "LAB01", price_text: approved ? "120.50" : "120", flags: ["verify_price"],
          translated: [], selected: true, approved, eligible: false, action: "add",
        }],
        counts: { total: 1, selected: 1, unresolved: approved ? 0 : 1, eligible: 0,
          excluded: 0, added: 1, updated: 0, unchanged: 0 },
      });
      if (status === "queued") status = "review";
      return result;
    }
    if (path === "/import" && req.method() === "PATCH") {
      expect(req.postDataJSON()).toMatchObject({
        action: "save", review_revision: 1, row: { id: "item", price_text: "120.50", approved: true },
      });
      approved = true;
    } else if (path === "/import/apply") {
      expect(req.postDataJSON()).toEqual({ ...draft, review_revision: 2 });
      revision++;
      if (conflict) {
        conflict = false;
        return route.fulfill({ status: 409, json: { error: { code: "STALE", message: "Draft changed" } } });
      }
      status = "applied";
      return send({ added: 1, updated: 0, unchanged: 0, excluded: 0, revision });
    } else if (path === "/publish") {
      expect(req.postDataJSON()).toEqual(draft);
      expect(published).toBe(false);
      published = true;
    } else if (path === "/poster") {
      expect(req.postDataJSON()).toEqual({ version: 2, action: retried ? "displayed" : "retry" });
      if (retried) displayed = true;
      retried = true;
    } else if (path === "/activate") {
      active = true;
    } else {
      throw new Error(`Unexpected tariff route ${path}`);
    }
    return send({});
  });

  await signIn(page);
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await page.getByLabel("Rate card file").setInputFiles({
    name: "clinic.csv", mimeType: "text/csv", buffer: Buffer.from(csv),
  });
  await button("Upload for review").click();
  await expect(page.getByText(/Sheet 1 • row 2/)).toBeVisible();
  await page.reload();
  await page.getByRole("button", { name: /Resume import/ }).first().click();
  await expect(button("Apply selected to draft")).toBeDisabled();
  await button("Review LAB01").click();
  await page.setViewportSize({ width: 360, height: 800 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  const axe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
  expect(axe.violations).toEqual([]);
  await page.getByLabel("Standard rate (₹)").fill("120.50");
  await page.getByLabel("Service code").fill("EXISTING");
  await expect(button("Save and approve")).toBeDisabled();
  await page.getByLabel("Service code").fill("LAB01");
  await button("Save and approve").click();
  await button("Apply selected to draft").click();
  await button("Refresh and compare").click();
  await button("Apply selected to draft").click();
  await expect(page.getByText(/1 added · 0 updated/)).toBeVisible();
  await expect(page.getByText("Sample collection included")).toBeVisible();
  await expect(page.getByText("CBC रक्त तपासणी", { exact: true }).last()).toBeVisible();
  expect(published).toBe(false);
  await expect(button("Publish version 2")).toBeDisabled();
  await page.getByLabel(/reviewed the whole draft/).check();
  await button("Publish version 2").click();
  await button("Retry poster").click();
  await expect(page.getByRole("link", { name: /Download A4 poster/ })).toHaveAttribute("href", `${base}/poster?version=2`);
  await button("Mark as displayed").click();
  await expect(page.getByText(/Displayed at the clinic/)).toBeVisible();
  expect(active).toBe(false);
  page.once("dialog", (dialog) => dialog.accept());
  await button("Activate website").click();
  await expect(page.getByText("Website live", { exact: true }).first()).toBeVisible();
});

test("a real CSV stays private until publication and appears in every locale", async ({ page }) => {
  test.setTimeout(120_000);
  test.skip(process.env.E2E_DISPOSABLE_DB !== "1", "Only publish on an isolated test database.");
  await signIn(page);
  await page.getByLabel("Rate card file").setInputFiles({
    name: "clinic.csv", mimeType: "text/csv", buffer: Buffer.from(csv.replace("LAB01,", "INTEGRATION01,")),
  });
  await page.getByRole("button", { name: "Upload for review" }).click();
  const approve = page.getByRole("button", { name: "Approve all eligible translations" });
  await expect(approve).toBeEnabled({ timeout: 30_000 });
  await approve.click();
  const applied = page.waitForResponse((response) => response.url().endsWith("/apply"));
  await page.getByRole("button", { name: "Apply selected to draft" }).click();
  expect((await applied).status()).toBe(200);
  await expect(page.getByText(/1 added · 0 updated/)).toBeVisible({ timeout: 15_000 });
  const visitor = await page.context().newPage();
  await visitor.goto("/en");
  await expect(visitor.getByText(rate.name_en, { exact: true })).toHaveCount(0);
  await page.getByLabel(/reviewed the whole draft/).check();
  await page.getByRole("button", { name: "Publish version 2" }).click();
  await expect(page.getByText("Published v2", { exact: true })).toBeVisible({ timeout: 20_000 });
  for (const lang of ["en", "mr", "hi"] as const) {
    await visitor.goto(`/${lang}`);
    await visitor.getByRole("searchbox").fill("INTEGRATION01");
    await expect(visitor.locator("tbody")).toContainText(rate[`name_${lang}`]);
    await expect(visitor.locator("tbody")).toContainText("₹120.50");
  }
});
