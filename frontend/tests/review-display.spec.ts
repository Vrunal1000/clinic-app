import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Outputs, Publication } from "../app/dashboard/tariffs/publication";
import type { Overview } from "../app/dashboard/tariffs/review";

const draft: Overview = {
  draft_id: "current", version: 5, revision: 2, live_version: 4, owner: false, website_live: false,
  warnings: [], jobs: [], changes: [], poster: null,
};
const act = async () => true;

describe("publication review", () => {
  it("does not offer an outdated poster as the current printable version", () => {
    const html = renderToStaticMarkup(createElement(Outputs, {
      draft: { ...draft, poster: { version: 3, status: "ready", displayed: true } }, act,
    }));
    expect(html).toContain("out of date");
    expect(html).not.toContain("Download A4");
    expect(html).not.toContain("Displayed at the clinic");
    expect(html).not.toContain("Activate website");
  });

  it("shows all changed text and exact paise even for a description-only change", () => {
    const before = {
      name_en: "Visit", name_mr: "भेट", name_hi: "परामर्श", category: "consultation",
      standard_rate_inr: "20.05", description_en: "At home",
    };
    const after = { ...before, description_en: "At clinic" };
    const html = renderToStaticMarkup(createElement(Publication, {
      draft: { ...draft, changes: [{ code: "V01", before, after }] }, act,
    }));
    expect(html).toContain("At home");
    expect(html).toContain("At clinic");
    expect(html).toContain("₹20.05");
    expect(html).toContain('lang="mr"');
    expect(html).toContain('lang="hi"');
  });
});
