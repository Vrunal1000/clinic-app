"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireTenant } from "@/features/tenancy/session";
import { dbFailure, done, fail, goTo, type ActionState } from "@/lib/action";
import { parseRupees } from "@/lib/money";

const refresh = (slug: string) => revalidatePath(`/dashboard/t/${slug}`, "layout");
const quantity = z.coerce.number().int().min(1).max(10000);
const patient = z.object({ patient_name: z.string().trim().min(1).max(160), patient_phone: z.string().trim().max(30).default("") });

export async function createBill(slug: string, _: ActionState, form: FormData): Promise<ActionState> {
  const parsed = patient.extend({ practitioner_name: z.string().trim().max(160).default("") }).safeParse(Object.fromEntries(form));
  if (!parsed.success) return fail("Enter the patient's name.");
  const { db, tenant } = await requireTenant(slug);
  const { data: tariff } = await db.from("tariff_versions").select("id").eq("tenant_id", tenant.id).eq("status", "published").maybeSingle();
  if (!tariff) return fail("Publish your rates before creating a bill.");
  const { data, error } = await db.from("bills").insert({ ...parsed.data, tenant_id: tenant.id, tariff_version_id: tariff.id }).select("id").single();
  if (error) return dbFailure(error);
  return goTo(`/t/${slug}/bills/${data.id}`);
}

export async function addTariffLine(slug: string, billId: string, _: ActionState, form: FormData): Promise<ActionState> {
  const parsed = z.object({ item: z.uuid(), quantity }).safeParse(Object.fromEntries(form));
  if (!parsed.success) return fail("Choose a service and a quantity.");
  const { db, tenant } = await requireTenant(slug);
  const { data: item } = await db.from("tariff_items").select("version_id, name_en, price_paise").eq("tenant_id", tenant.id).eq("id", parsed.data.item).maybeSingle();
  if (!item) return fail("This service is no longer listed.");
  const raw = String(form.get("price") ?? "").trim();
  const price = raw === "" ? Number(item.price_paise) : parseRupees(raw);
  if (price === null) return fail("Enter the price in rupees, or leave it empty to use the displayed rate.");
  const { error } = await db.from("bill_lines").insert({
    tenant_id: tenant.id, bill_id: billId, kind: "tariff", tariff_version_id: item.version_id, tariff_item_id: parsed.data.item,
    description: item.name_en, quantity: parsed.data.quantity, unit_price_paise: price,
  });
  if (error) return dbFailure(error);
  refresh(slug);
  return done("Added.");
}

export async function addEstimateLine(slug: string, billId: string, _: ActionState, form: FormData): Promise<ActionState> {
  const parsed = z.object({ line: z.uuid(), quantity }).safeParse(Object.fromEntries(form));
  if (!parsed.success) return fail("Choose an item and a quantity.");
  const { db, tenant } = await requireTenant(slug);
  const { data: line } = await db.from("estimate_lines").select("description, unit_price_paise").eq("tenant_id", tenant.id).eq("id", parsed.data.line).maybeSingle();
  if (!line) return fail("This estimate item was not found.");
  const { error } = await db.from("bill_lines").insert({
    tenant_id: tenant.id, bill_id: billId, kind: "additional", estimate_line_id: parsed.data.line,
    description: line.description, quantity: parsed.data.quantity, unit_price_paise: line.unit_price_paise,
  });
  if (error) return dbFailure(error);
  refresh(slug);
  return done("Added.");
}

export async function addEmergencyLine(slug: string, billId: string, _: ActionState, form: FormData): Promise<ActionState> {
  const parsed = z.object({ description: z.string().trim().min(2).max(300), quantity, emergency_reason: z.string().trim().min(5).max(1000) }).safeParse(Object.fromEntries(form));
  const price = parseRupees(String(form.get("price") ?? ""));
  if (!parsed.success || price === null) return fail("Enter the service, quantity, price and why it was an emergency.");
  const { db, tenant } = await requireTenant(slug);
  const { error } = await db.from("bill_lines").insert({ ...parsed.data, tenant_id: tenant.id, bill_id: billId, kind: "emergency", unit_price_paise: price });
  if (error) return dbFailure(error);
  refresh(slug);
  return done("Added.");
}

export async function removeBillLine(slug: string, id: string): Promise<ActionState> {
  const { db, tenant } = await requireTenant(slug);
  const { error } = await db.from("bill_lines").delete().eq("tenant_id", tenant.id).eq("id", id);
  if (error) return dbFailure(error);
  refresh(slug);
  return done("Removed.");
}

export async function setDiscount(slug: string, billId: string, _: ActionState, form: FormData): Promise<ActionState> {
  const discount_paise = parseRupees(String(form.get("discount") || "0"));
  if (discount_paise === null) return fail("Enter the discount in rupees.");
  const { db, tenant } = await requireTenant(slug);
  const { error } = await db.from("bills").update({ discount_paise }).eq("tenant_id", tenant.id).eq("id", billId);
  if (error) return dbFailure(error);
  refresh(slug);
  return done("Discount saved.");
}

export async function finalizeBill(slug: string, id: string): Promise<ActionState> {
  const { db } = await requireTenant(slug);
  const { error } = await db.rpc("finalize_bill", { p_id: id });
  if (error) return dbFailure(error);
  refresh(slug);
  return done("Bill finalised.");
}

export async function cancelBill(slug: string, id: string, _: ActionState, form: FormData): Promise<ActionState> {
  const { db } = await requireTenant(slug);
  const { error } = await db.rpc("cancel_bill", { p_id: id, p_reason: String(form.get("reason") ?? "").slice(0, 500) });
  if (error) return dbFailure(error);
  refresh(slug);
  return done("Bill cancelled.");
}

export async function reissueBill(slug: string, id: string): Promise<ActionState> {
  const { db, tenant } = await requireTenant(slug);
  const [{ data: old }, { data: tariff }] = await Promise.all([
    db.from("bills").select("patient_name, patient_phone, practitioner_name").eq("tenant_id", tenant.id).eq("id", id).eq("status", "cancelled").maybeSingle(),
    db.from("tariff_versions").select("id").eq("tenant_id", tenant.id).eq("status", "published").maybeSingle(),
  ]);
  if (!old || !tariff) return fail("Only a cancelled bill can be reissued.");
  const { data, error } = await db.from("bills").insert({ ...old, tenant_id: tenant.id, tariff_version_id: tariff.id, replaces_bill_id: id }).select("id").single();
  if (error) return dbFailure(error);
  return goTo(`/t/${slug}/bills/${data.id}`);
}

export async function createEstimate(slug: string, _: ActionState, form: FormData): Promise<ActionState> {
  const parsed = patient.extend({ reason: z.string().trim().min(3).max(1000) }).safeParse(Object.fromEntries(form));
  if (!parsed.success) return fail("Enter the patient's name and the reason.");
  const { db, tenant } = await requireTenant(slug);
  // RETURNING id is covered by the member read policy.
  const { data, error } = await db.from("estimates").insert({ ...parsed.data, tenant_id: tenant.id }).select("id").single();
  if (error) return dbFailure(error);
  return goTo(`/t/${slug}/estimates/${data.id}`);
}

export async function addEstimateItem(slug: string, estimateId: string, _: ActionState, form: FormData): Promise<ActionState> {
  const parsed = z.object({ description: z.string().trim().min(2).max(300), quantity }).safeParse(Object.fromEntries(form));
  const price = parseRupees(String(form.get("price") ?? ""));
  if (!parsed.success || price === null) return fail("Enter the item, quantity and price.");
  const { db, tenant } = await requireTenant(slug);
  const { error } = await db.from("estimate_lines").insert({ ...parsed.data, tenant_id: tenant.id, estimate_id: estimateId, unit_price_paise: price });
  if (error) return dbFailure(error);
  refresh(slug);
  return done("Added.");
}

export async function removeEstimateItem(slug: string, id: string): Promise<ActionState> {
  const { db, tenant } = await requireTenant(slug);
  const { error } = await db.from("estimate_lines").delete().eq("tenant_id", tenant.id).eq("id", id);
  if (error) return dbFailure(error);
  refresh(slug);
  return done("Removed.");
}

export async function issueEstimate(slug: string, id: string): Promise<ActionState> {
  const { db } = await requireTenant(slug);
  const { error } = await db.rpc("issue_estimate", { p_id: id });
  if (error) return dbFailure(error);
  refresh(slug);
  return done("Estimate issued. Print it for the patient.");
}

export async function decideEstimate(slug: string, id: string, _: ActionState, form: FormData): Promise<ActionState> {
  const parsed = z.object({
    decision: z.enum(["consented", "declined"]), name: z.string().trim().min(2).max(160),
    relation: z.string().trim().min(2).max(80), method: z.enum(["signed_paper", "signed_screen"]),
  }).safeParse(Object.fromEntries(form));
  if (!parsed.success) return fail("Enter who decided and their relationship to the patient.");
  const v = parsed.data;
  const { db } = await requireTenant(slug);
  const { error } = await db.rpc("decide_estimate", { p_id: id, p_consented: v.decision === "consented", p_name: v.name, p_relation: v.relation, p_method: v.method });
  if (error) return dbFailure(error);
  refresh(slug);
  return done("Decision recorded.");
}
