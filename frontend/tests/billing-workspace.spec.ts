import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { RecordView } from "../app/dashboard/billing/record";
import type { Detail } from "../app/dashboard/billing/contract";
import { BillingContext, createBillingClient } from "../app/dashboard/billing/service";

const base = {
  revision: "be8b3097-9f85-44bd-9c8f-ed9ac65a2bf5",
  id: "bill", patient_name: "Patient", patient_phone: "", number: 7, total_paise: 30001, created_at: "2026-12-01",
  lines: [{ id: "line", description: "Consultation", quantity: 1, unit_price_paise: 30001 }],
};
const bill = { ...base, cancel_reason: null, replaces_bill_id: null };
function render(item: Detail, manager = false) {
  const client = createBillingClient({ userId: "user", clinicId: "clinic" }, () => {});
  return renderToStaticMarkup(createElement(BillingContext.Provider, { value: client }, createElement(RecordView, {
    item, manager, save: async () => false, download: () => {}, finalize: () => {},
  })));
}

it("offers editable draft lines and exact totals, never printing a draft", () => {
  const html = render({ ...bill, status: "draft", number: null });
  expect(html).toContain("₹300.01");
  for (const action of ["Remove", "Edit patient", "Finalise bill", "Listed service", "Additional", "Emergency"]) {
    expect(html).toContain(action);
  }
  expect(html).not.toContain("Download");
});

it("allows staff to record a signed decision only while issued and print every issued state", () => {
  for (const status of ["issued", "consented", "declined"] as const) {
    const html = render({ ...base, status, reason: "Procedure" });
    for (const text of ["Record decision", "Consented", "Declined", "Signed on paper", "Signed on screen"]) {
      expect(html.includes(`>${text}<`)).toBe(status === "issued");
    }
    expect(html).toContain("A4");
    expect(html).toContain("80 mm");
    expect(html).not.toContain("Remove");
  }
});

it("limits cancellation and reissue to the right role and lifecycle state", () => {
  const final = { ...bill, status: "finalized" as const };
  const cancelled = { ...bill, status: "cancelled" as const, cancel_reason: "Wrong charge" };
  expect(render(final)).not.toContain("Cancel bill");
  expect(render(final)).toContain("Download");
  expect(render(final, true)).toContain("Cancel bill");
  expect(render(final, true)).not.toContain("Edit patient");
  expect(render(cancelled)).not.toContain("Reissue");
  expect(render(cancelled, true)).toContain("Reissue");
  expect(render(cancelled, true)).toMatch(/rates have changed.*without charges/i);
  expect(render(cancelled, true)).toContain("Wrong charge");
  expect(render(cancelled, true)).not.toContain("Download");
});
