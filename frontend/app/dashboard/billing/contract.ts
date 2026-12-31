import { z } from "zod";

const id = z.uuid();
const collection = z.enum(["bills", "estimates"]);
const cursor = id.optional();
const field = z.string().trim().refine(value => !value.includes("\0"));
const text = field.min(1).max(1000);
const patient = { patient_name: text.max(160), patient_phone: field.max(30) };
const money = z.int().nonnegative();
const amounts = { quantity: z.int().min(1).max(10000), unit_price_paise: money.max(10000000000) };
const line = { action: z.literal("billLine"), id, ...amounts };

// One fixed staff endpoint. No caller-supplied HTTP method, path, tenant or download URL.
export const command = z.union([
  z.strictObject({ action: z.literal("check") }),
  z.strictObject({ action: z.literal("rates"), cursor }),
  z.strictObject({ action: z.literal("list"), collection, cursor }),
  z.strictObject({ action: z.literal("open"), collection, id }),
  z.strictObject({ action: z.literal("createBill"), ...patient }),
  z.strictObject({ action: z.literal("createEstimate"), ...patient, reason: text }),
  z.strictObject({ action: z.literal("edit"), id, ...patient }),
  z.strictObject({ ...line, kind: z.literal("tariff"), tariff_item_id: id }),
  z.strictObject({ ...line, kind: z.literal("additional"), estimate_line_id: id }),
  z.strictObject({ ...line, kind: z.literal("emergency"), description: text.max(200), emergency_reason: text }),
  z.strictObject({ action: z.literal("estimateLine"), id, ...amounts, description: text.max(200), tariff_item_id: id.optional() }),
  z.strictObject({ action: z.literal("remove"), collection, id, line_id: id }),
  z.strictObject({ action: z.literal("issue"), id, revision: id }),
  z.strictObject({
    action: z.literal("decision"), id, decision: z.enum(["consented", "declined"]),
    name: text.max(160), relation: text.max(100), method: z.enum(["signed_paper", "signed_screen"]),
  }),
  z.strictObject({ action: z.literal("finalize"), id, key: id, revision: id }),
  z.strictObject({ action: z.literal("cancel"), id, reason: text.min(3) }),
  z.strictObject({ action: z.literal("reissue"), id }),
  z.strictObject({
    action: z.literal("print"), kind: z.enum(["bill", "estimate"]), record_id: id, format: z.enum(["a4", "thermal"]),
  }),
  z.strictObject({ action: z.literal("poll"), id }),
]);
export type Command = z.infer<typeof command>;
export type Collection = z.infer<typeof collection>;
export type Change = Exclude<Command, { action: "check" | "rates" | "list" | "open" | "print" | "poll" | "finalize" }>;

const summary = z.object({
  id, revision: id, patient_name: z.string(), patient_phone: z.string(), number: z.int().nullable(),
  status: z.enum(["draft", "issued", "consented", "declined", "finalized", "cancelled"]),
  total_paise: money, created_at: z.string(),
});
const lines = z.array(z.object({
  id, description: z.string(), quantity: z.int().positive(), unit_price_paise: money,
  kind: z.enum(["tariff", "additional", "emergency"]).nullish(), estimate_line_id: id.nullish(),
  tariff_item_id: id.nullish(), emergency_reason: z.string().nullish(),
}));
export const bill = summary.extend({
  lines, status: z.enum(["draft", "finalized", "cancelled"]), cancel_reason: z.string().nullable(), replaces_bill_id: id.nullable(),
});
export const estimate = summary.extend({
  lines, status: z.enum(["draft", "issued", "consented", "declined"]), reason: z.string(),
});
export const records = z.object({ items: z.array(summary), next_cursor: id.nullable() });
export const rates = z.object({
  items: z.array(z.object({ id, code: z.string(), name_en: z.string(), standard_rate_paise: money })),
  next_cursor: id.nullable(),
});
export const job = z.object({ id, status: z.enum(["queued", "ready", "failed"]), download_url: z.string().nullish() });
export type Summary = z.infer<typeof summary>;
export type Detail = z.infer<typeof bill> | z.infer<typeof estimate>;
export type Rate = z.infer<typeof rates>["items"][number];

export const corrections = {
  ESTIMATE_EXCEEDED: "Reduce the price or quantity. Check how much of the consented estimate has already been billed.",
  CONSENT_REQUIRED: "Check that the patient name and phone match the consented estimate. Remove linked items before changing the patient.",
  RATE_EXCEEDS_TARIFF: "Reduce the unit price to the published rate or less.",
  DOCUMENT_LOCKED: "This document is no longer editable. Refresh to see the latest version.",
  TARIFF_SUPERSEDED: "Use a new draft and current published rates. Check any linked estimate is also up to date.",
};
export const correction = z.enum(Object.keys(corrections) as (keyof typeof corrections)[]);

export function eligible(patient: Pick<Summary, "patient_name" | "patient_phone">, item: Summary) {
  return item.status === "consented" && patient.patient_name === item.patient_name && patient.patient_phone === item.patient_phone;
}

export function paise(value: string) {
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(value);
  if (!match) return null;
  const amount = Number(match[1] + (match[2] ?? "").padEnd(2, "0"));
  return Number.isSafeInteger(amount) ? amount : null;
}

export function rupees(amount: number) {
  const digits = String(amount).padStart(3, "0");
  return `${digits.slice(0, -2)}.${digits.slice(-2)}`;
}

export function inr(amount: number) {
  const [whole, fraction] = rupees(amount).split(".");
  return `₹${Number(whole).toLocaleString("en-IN")}.${fraction}`;
}
