import "server-only";
import { chromium, type Browser } from "playwright-core";

export type PdfFormat = "a4" | "a3" | "thermal";

/** Uses a hosted browser, an installed Chromium, or Edge/Chrome in local development. */
async function openBrowser(): Promise<Browser> {
  if (process.env.CHROMIUM_CDP_URL) return chromium.connectOverCDP(process.env.CHROMIUM_CDP_URL);
  if (process.env.CHROMIUM_PATH) return chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
  return chromium.launch({ channel: process.platform === "win32" ? "msedge" : "chrome" });
}

/** Renders one of our own print pages as the signed-in user. Never pass a caller-supplied URL. */
export async function renderPdf(url: string, cookieHeader: string, format: PdfFormat): Promise<Buffer> {
  const browser = await openBrowser();
  try {
    const context = await browser.newContext();
    const { origin } = new URL(url);
    await context.addCookies(
      cookieHeader.split("; ").filter((c) => c.startsWith("sb-")).map((c) => {
        const i = c.indexOf("=");
        return { name: c.slice(0, i), value: c.slice(i + 1), url: origin };
      }),
    );
    const page = await context.newPage();
    const response = await page.goto(url, { waitUntil: "load", timeout: 30_000 });
    // A redirect means the session was not accepted, so never print the login page.
    if (!response?.ok() || page.url() !== url) throw new Error(`Print page returned ${response?.status()}`);
    await page.evaluate(() => document.fonts.ready);
    await page.emulateMedia({ media: "print" });
    if (format === "thermal") {
      const height = await page.locator(".sheet").evaluate((el) => Math.ceil(el.getBoundingClientRect().height));
      return await page.pdf({ width: "80mm", height: `${height + 48}px`, margin: { top: "4mm", bottom: "4mm", left: "4mm", right: "4mm" } });
    }
    return await page.pdf({ format: format === "a3" ? "A3" : "A4", margin: { top: "12mm", bottom: "12mm", left: "12mm", right: "12mm" } });
  } finally {
    await browser.close();
  }
}
