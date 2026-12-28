import { describe, expect, it } from "vitest";
import { PATIENT_RIGHTS } from "@/features/charter/content";
import { penaltyCategory, registrationStatus, todayInIndia } from "@/features/compliance/rules";
import { classifyHost, originFor } from "@/lib/hosts";
import { formatRupees, parseRupees } from "@/lib/money";

describe("host routing", () => {
  const root = "example.test:3000";
  it.each([
    ["example.test:3000", { kind: "marketing" }],
    ["www.example.test", { kind: "marketing" }],
    ["APP.example.test:3000", { kind: "app" }],
    ["care.example.test", { kind: "site", host: "care.example.test" }],
    ["drxclinic.com", { kind: "site", host: "drxclinic.com" }],
    ["app.example.test.evil.com", { kind: "site", host: "app.example.test.evil.com" }],
  ])("classifies %s", (host, expected) => expect(classifyHost(host, root)).toEqual(expected));

  it("uses http only for localhost", () => {
    expect(originFor("app", "localhost:3000")).toBe("http://app.localhost:3000");
    expect(originFor("app", "example.com")).toBe("https://app.example.com");
  });
});

describe("money", () => {
  it.each([["500", 50000], ["1,234.5", 123450], ["0.29", 29], ["19.99", 1999]])("parses %s", (input, paise) =>
    expect(parseRupees(input)).toBe(paise));
  it.each(["", "-1", "1.234", "abc", "1e5"])("rejects %j", (input) => expect(parseRupees(input)).toBeNull());
  it("uses Indian digit grouping", () => expect(formatRupees(12345600)).toBe("₹1,23,456"));
});

describe("compliance rules", () => {
  it.each([
    ["clinic", 0, "I"], ["sample_collection_centre", 0, "I"], ["medical_laboratory", 0, "II"],
    ["hospital", 30, "III"], ["hospital", 31, "IV"], ["nursing_home", 100, "IV"], ["hospital", 101, "V"],
  ] as const)("%s with %i beds is category %s", (type, beds, category) =>
    expect(penaltyCategory(type, beds)).toBe(category));

  it("tracks registration expiry", () => {
    const on = (expires_on: string) => registrationStatus({ kind: "provisional", expires_on }, "2027-01-01");
    expect(registrationStatus(null, "2027-01-01")).toBe("missing");
    expect(on("2026-12-31")).toBe("expired");
    expect(on("2027-01-01")).toBe("renewal_due");
    expect(on("2027-06-30")).toBe("valid");
  });

  it("uses the Indian calendar day", () =>
    expect(todayInIndia(new Date("2026-12-31T19:00:00Z"))).toBe("2027-01-01"));
});

it("carries all 11 statutory rights in every language", () => {
  expect(PATIENT_RIGHTS).toHaveLength(11);
  for (const right of PATIENT_RIGHTS) {
    expect(right.en).toBeTruthy();
    expect(right.mr).toMatch(/[\u0900-\u097F]/);
    expect(right.hi).toMatch(/[\u0900-\u097F]/);
  }
});
