import { expect, it } from "vitest";
import { copy } from "../lib/copy";
import { displayRate, isDemo, language, languageUrl, matchesRate } from "../lib/storefront";

const glucose = {
  code: "GLU-F", category: "investigation", standard_rate_inr: "80.00",
  name_en: "Fasting blood glucose", name_mr: "उपाशीपोटी रक्तातील साखर", name_hi: "खाली पेट रक्त शर्करा",
  description_en: "Blood test", description_mr: "रक्त तपासणी", description_hi: "रक्त परीक्षण",
} as const;
it.each(["consultation", "procedure", "investigation", "room", "package"] as const)(
  "localizes the API category %s", (category) => {
    expect(copy.en[category]).toBeTruthy();
    expect(copy.mr[category]).toMatch(/\p{Script=Devanagari}/u);
    expect(copy.hi[category]).toMatch(/\p{Script=Devanagari}/u);
  },
);
it.each(["fasting", "	GLu-F ", "उपाशीपोटी", "परीक्षण", "शर्करा", ""])(
  "finds rates across languages by %s", (term) => expect(matchesRate(glucose, term, "")).toBe(true),
);
it("combines search and category filtering", () => {
  expect(matchesRate(glucose, "glucose", "consultation")).toBe(false);
  expect(matchesRate(glucose, "glucose", "investigation")).toBe(true);
  expect(matchesRate(glucose, "unrelated", "")).toBe(false);
});
it("displays rupees without rounding paise or showing redundant decimals", () => {
  expect(displayRate("80.00")).toBe("₹80");
  expect(displayRate("123456.01")).toBe("₹1,23,456.01");
});
it("changes language while preserving repeated query parameters", () => {
  expect(language("hi")).toBe("hi");
  expect(language("other")).toBe("en");
  expect(languageUrl({ lang: "en", ref: ["desk", "qr"] }, "mr")).toBe("/mr?ref=desk&ref=qr");
  expect(languageUrl({}, "hi")).toBe("/hi");
  expect(languageUrl({ ref: "desk" }, "mr", "/site/clinic")).toBe("/site/clinic/mr?ref=desk");
  expect(languageUrl({}, "en", "/site/clinic")).toBe("/site/clinic/en");
});
it("marks only synthetic registration or council IDs as demo", () => {
  expect(isDemo(null, ["DEMO-123"])).toBe(true);
  expect(isDemo("DEMO-456", [])).toBe(true);
  expect(isDemo("REG-123", ["ABC-123"])).toBe(false);
});
