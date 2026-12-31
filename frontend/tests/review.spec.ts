import { describe, expect, it } from "vitest";
import {
  canApply, canManage, editFields, matches, sameDraft, uploadProblem, type Row,
} from "../app/dashboard/tariffs/review";

const row: Row = {
  id: "row-1", source_page: 2, source_text: "CBC • ₹१२०.५०", code: "LAB01",
  category: "investigation", name_en: "CBC", name_mr: "CBC रक्त तपासणी",
  name_hi: "CBC रक्त परीक्षण", price_text: "120.50", flags: ["verify_price"],
  translated: ["mr", "hi"], selected: true, approved: false, action: "update", eligible: false,
};
const draft = { draft_id: "draft-1", revision: 7 };
const job = { ...draft, status: "review", counts: { selected: 51, unresolved: 0 } };

describe("tariff review safeguards", () => {
  it("only offers management to owners and clinic admins", () => {
    expect(["staff", "superadmin", "clinic_admin", "clinic_owner"].filter(canManage))
      .toEqual(["clinic_admin", "clinic_owner"]);
  });

  it("accepts the supported file types and checks size before upload", () => {
    for (const extension of ["csv", "XLSX", "xls", "jpeg", "jpg", "png", "PDF"]) {
      expect(uploadProblem({ name: `rates.${extension}`, size: 10 * 1024 ** 2 })).toBeNull();
    }
    expect(uploadProblem({ name: "rates.xlsm", size: 30 })).toMatch(/Excel/);
    expect(uploadProblem({ name: "rates.pdf", size: 10 * 1024 ** 2 + 1 })).toMatch(/10 MB/);
    expect(uploadProblem({ name: "rates.csv", size: 0 })).toMatch(/empty/);
  });

  it("sends only editable fields, preserves paise and never carries approval into edits", () => {
    expect(editFields({ ...row, approved: true })).toEqual({
      id: "row-1", code: "LAB01", category: "investigation", name_en: "CBC",
      name_mr: "CBC रक्त तपासणी", name_hi: "CBC रक्त परीक्षण", price_text: "120.50",
      selected: true, approved: false,
    });
    expect(editFields()).not.toHaveProperty("id");
  });

  it("distinguishes unresolved flags from excluded and already approved rows", () => {
    expect(matches(row, "attention")).toBe(true);
    expect(matches({ ...row, flags: [] }, "attention")).toBe(true);
    expect(matches({ ...row, selected: false }, "attention")).toBe(false);
    expect(matches({ ...row, approved: true }, "attention")).toBe(false);
    expect(matches({ ...row, selected: false }, "excluded")).toBe(true);
    expect(matches(row, "update")).toBe(true);
    expect(matches(row, "add")).toBe(false);
  });

  it("gates apply on both draft identifiers and all-page review counts", () => {
    expect(canApply(job, draft)).toBe(true);
    expect(sameDraft(job, { ...draft, revision: 8 })).toBe(false);
    expect(canApply(job, { ...draft, draft_id: "new" })).toBe(false);
    expect(canApply({ ...job, status: "running" }, draft)).toBe(false);
    expect(canApply({ ...job, counts: { selected: 51, unresolved: 1 } }, draft)).toBe(false);
    expect(canApply({ ...job, counts: { selected: 0, unresolved: 0 } }, draft)).toBe(false);
  });
});
