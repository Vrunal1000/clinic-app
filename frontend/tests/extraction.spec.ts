import { describe, expect, it } from "vitest";
import fixtures from "../../shared/tariff-extraction.v1.fixtures.json";
import artifact from "../../shared/tariff-extraction.v1.json";
import { extractedRow, extractionSchemas } from "../lib/tariff-import";

describe("worker contract", () => {
  it("matches the checked-in provider schemas", () => {
    expect(extractionSchemas()).toEqual(artifact);
  });

  it("accepts source-backed rows and rejects invalid types and extra fields", () => {
    expect(extractedRow.parse(fixtures.valid)).toEqual(fixtures.valid);
    for (const changes of fixtures.invalidOverrides) {
      expect(extractedRow.safeParse({ ...fixtures.valid, ...changes }).success).toBe(false);
    }
  });
});
