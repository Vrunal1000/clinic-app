"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { UNIT_NAMES } from "@/features/tariff/units";
import { requireTenant } from "@/features/tenancy/session";
import { dbFailure, done, fail, type ActionState } from "@/lib/action";
import { parseRupees } from "@/lib/money";

const text = (max: number) => z.string().trim().max(max).default("");
const refresh = (slug: string) => revalidatePath(`/dashboard/t/${slug}`, "layout");

const profile = z.object({
  name_en: z.string().trim().min(2).max(160), name_mr: text(160), name_hi: text(160),
  address: text(400), district: text(80), pincode: z.string().trim().regex(/^([1-9]\d{5})?$/),
  phone: text(30), emergency_phone: text(30),
  whatsapp: z.string().transform((v) => v.replace(/\D/g, "")).transform((v) => (v.length === 10 ? `91${v}` : v)).pipe(z.string().regex(/^([1-9]\d{9,14})?$/)),
  grievance_name: text(120), grievance_phone: text(30), grievance_email: z.union([z.literal(""), z.email()]),
  opening_hours: text(400),
});

export async function saveProfile(slug: string, _: ActionState, form: FormData): Promise<ActionState> {
  const parsed = profile.safeParse(Object.fromEntries(form));
  if (!parsed.success) return fail(`Check this field: ${String(parsed.error.issues[0].path[0]).replaceAll("_", " ")}.`);
  const { db, tenant, isManager } = await requireTenant(slug);
  if (!isManager) return fail("Only an owner or admin can change this.");
  const { error } = await db.from("tenants").update(parsed.data).eq("id", tenant.id);
  if (error) return dbFailure(error);
  refresh(slug);
  return done("Saved.");
}

export async function setPublished(slug: string, published: boolean): Promise<ActionState> {
  const { db, tenant, isManager } = await requireTenant(slug);
  if (!isManager) return fail("Only an owner or admin can change this.");
  const { error } = await db.from("tenants").update({ published }).eq("id", tenant.id);
  if (error) return dbFailure(error);
  refresh(slug);
  return done(published ? "Your website is live." : "Your website is hidden.");
}

const registration = z.object({
  kind: z.enum(["provisional", "permanent", "prior_law"]),
  number: z.string().trim().min(1).max(100),
  issued_on: z.iso.date(),
  expires_on: z.iso.date(),
}).refine((v) => v.expires_on > v.issued_on);

/** Detects the type from file contents; the browser-supplied type is not trusted. */
function sniff(bytes: Uint8Array): { ext: string; type: string } | null {
  const starts = (...sig: number[]) => sig.every((b, i) => bytes[i] === b);
  if (starts(0x25, 0x50, 0x44, 0x46, 0x2d)) return { ext: "pdf", type: "application/pdf" };
  if (starts(0x89, 0x50, 0x4e, 0x47)) return { ext: "png", type: "image/png" };
  if (starts(0xff, 0xd8, 0xff)) return { ext: "jpg", type: "image/jpeg" };
  return null;
}

export async function saveRegistration(slug: string, _: ActionState, form: FormData): Promise<ActionState> {
  const parsed = registration.safeParse(Object.fromEntries(form));
  if (!parsed.success) return fail("Enter the number and dates. The expiry must be after the issue date.");
  const { db, tenant, isManager } = await requireTenant(slug);
  if (!isManager) return fail("Only an owner or admin can change this.");

  let path: string | null = null;
  const file = form.get("certificate");
  if (file instanceof File && file.size > 0) {
    if (file.size > 5 * 1024 * 1024) return fail("The certificate must be 5 MB or smaller.");
    const bytes = new Uint8Array(await file.arrayBuffer());
    const kind = sniff(bytes);
    if (!kind) return fail("Upload the certificate as a PDF, PNG or JPEG.");
    path = `${tenant.id}/${randomUUID()}.${kind.ext}`;
    const { error } = await db.storage.from("certificates").upload(path, bytes, { contentType: kind.type });
    if (error) {
      console.error("certificate_upload_failed", error.message);
      return fail("The certificate could not be uploaded. Try again.");
    }
  }
  const v = parsed.data;
  const { error } = await db.rpc("replace_registration", {
    p_tenant: tenant.id, p_kind: v.kind, p_number: v.number, p_issued: v.issued_on, p_expires: v.expires_on, p_certificate: path,
  });
  if (error) return dbFailure(error);
  refresh(slug);
  return done("Registration saved.");
}

const practitioner = z.object({
  name: z.string().trim().min(2).max(160), qualification: z.string().trim().min(2).max(240),
  council: z.string().trim().min(2).max(160), registration_number: z.string().trim().min(1).max(80), speciality: text(120),
});

export async function savePractitioner(slug: string, id: string | null, _: ActionState, form: FormData): Promise<ActionState> {
  const parsed = practitioner.safeParse(Object.fromEntries(form));
  if (!parsed.success) return fail("Enter the name, qualification, council and registration number.");
  const lines = String(form.get("schedule") ?? "").split("\n").map((l) => l.trim()).filter(Boolean).slice(0, 14);
  const schedule = lines.map((l) => { const i = l.indexOf(":"); return i < 1 ? null : { days: l.slice(0, i).trim(), hours: l.slice(i + 1).trim() }; });
  if (schedule.some((s) => !s?.hours)) return fail("Write each schedule line as days: hours, for example Mon to Fri: 9 am to 1 pm.");
  const { db, tenant, isManager } = await requireTenant(slug);
  if (!isManager) return fail("Only an owner or admin can change this.");
  const row = { ...parsed.data, schedule };
  const { error } = id
    ? await db.from("practitioners").update(row).eq("id", id).eq("tenant_id", tenant.id)
    : await db.from("practitioners").insert({ ...row, tenant_id: tenant.id });
  if (error) return dbFailure(error);
  refresh(slug);
  return done("Doctor saved.");
}

export async function setPractitionerActive(slug: string, id: string, active: boolean): Promise<ActionState> {
  const { db, tenant, isManager } = await requireTenant(slug);
  if (!isManager) return fail("Only an owner or admin can change this.");
  const { error } = await db.from("practitioners").update({ active }).eq("id", id).eq("tenant_id", tenant.id);
  if (error) return dbFailure(error);
  refresh(slug);
  return done(active ? "Shown on the website." : "Hidden from the website.");
}

const rate = z.object({
  category: z.enum(["opd", "procedure", "lab_test", "bed_room"]),
  code: z.string().trim().min(1).max(40),
  name_en: z.string().trim().min(1).max(200), name_mr: text(200), name_hi: text(200),
  unit: z.string().refine((v) => v === "" || v in UNIT_NAMES),
});

export async function saveRate(slug: string, id: string | null, _: ActionState, form: FormData): Promise<ActionState> {
  const parsed = rate.safeParse(Object.fromEntries(form));
  const price_paise = parseRupees(String(form.get("price") ?? ""));
  if (!parsed.success) return fail("Enter a code and an English name.");
  if (price_paise === null) return fail("Enter the rate in rupees, for example 500 or 100.50.");
  const { db, tenant, isManager } = await requireTenant(slug);
  if (!isManager) return fail("Only an owner or admin can change this.");
  const row = { ...parsed.data, price_paise };
  if (id) {
    const { error } = await db.from("tariff_items").update(row).eq("id", id).eq("tenant_id", tenant.id);
    if (error) return dbFailure(error);
  } else {
    const { data: draft, error: draftError } = await db.from("tariff_versions").select("id").eq("tenant_id", tenant.id).eq("status", "draft").single();
    if (draftError) return dbFailure(draftError);
    const { error } = await db.from("tariff_items").insert({ ...row, tenant_id: tenant.id, version_id: draft.id });
    if (error) return dbFailure(error);
  }
  refresh(slug);
  return done("Rate saved in the draft.");
}

export async function deleteRate(slug: string, id: string): Promise<ActionState> {
  const { db, tenant, isManager } = await requireTenant(slug);
  if (!isManager) return fail("Only an owner or admin can change this.");
  const { error } = await db.from("tariff_items").delete().eq("id", id).eq("tenant_id", tenant.id);
  if (error) return dbFailure(error);
  refresh(slug);
  return done("Rate removed from the draft.");
}

export async function publishTariff(slug: string): Promise<ActionState> {
  const { db, tenant } = await requireTenant(slug);
  const { data, error } = await db.rpc("publish_tariff", { p_tenant: tenant.id });
  if (error) return dbFailure(error);
  refresh(slug);
  return done(`Version ${data} is live. Print new wall charts for reception.`);
}

export async function setAppointmentStatus(slug: string, id: string, _: ActionState, form: FormData): Promise<ActionState> {
  const status = z.enum(["new", "contacted", "confirmed", "closed"]).safeParse(form.get("status"));
  if (!status.success) return fail("Choose a status.");
  const { db, tenant } = await requireTenant(slug);
  const { error } = await db.from("appointments").update({ status: status.data }).eq("id", id).eq("tenant_id", tenant.id);
  if (error) return dbFailure(error);
  refresh(slug);
  return done("Updated.");
}

export async function addComplaint(slug: string, _: ActionState, form: FormData): Promise<ActionState> {
  const parsed = z.object({ complainant_name: z.string().trim().min(1).max(160), phone: text(30), details: z.string().trim().min(5).max(4000) }).safeParse(Object.fromEntries(form));
  if (!parsed.success) return fail("Enter the person's name and the complaint.");
  const { db, tenant } = await requireTenant(slug);
  const { error } = await db.from("complaints").insert({ ...parsed.data, tenant_id: tenant.id });
  if (error) return dbFailure(error);
  refresh(slug);
  return done("Complaint recorded.");
}

export async function updateComplaint(slug: string, id: string, _: ActionState, form: FormData): Promise<ActionState> {
  const parsed = z.object({ status: z.enum(["open", "in_progress", "resolved"]), resolution: text(4000) }).safeParse(Object.fromEntries(form));
  if (!parsed.success) return fail("Choose a status.");
  if (parsed.data.status === "resolved" && parsed.data.resolution.length < 3) return fail("Describe how the complaint was resolved.");
  const { db, tenant } = await requireTenant(slug);
  const { error } = await db.from("complaints")
    .update({ ...parsed.data, resolved_at: parsed.data.status === "resolved" ? new Date().toISOString() : null })
    .eq("id", id).eq("tenant_id", tenant.id);
  if (error) return dbFailure(error);
  refresh(slug);
  return done("Updated.");
}
