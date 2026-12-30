"use server";

import { createHash, randomBytes } from "node:crypto";
import { resolveTxt } from "node:dns/promises";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { dbFailure, done, fail, type ActionState } from "@/lib/action";
import { domainProvider } from "@/lib/domains";
import { env } from "@/lib/env";
import { originFor } from "@/lib/hosts";
import { serviceClient } from "@/lib/supabase/server";
import { username } from "./credentials";
import { requireTenant } from "./session";

const refresh = (slug: string) => revalidatePath(`/dashboard/t/${slug}`, "layout");

export async function markPosterPrinted(slug: string, version: number): Promise<ActionState> {
  const { db, tenant, isManager } = await requireTenant(slug);
  if (!isManager) return fail("Only an owner or admin can change this.");
  const { error } = await db.from("tenants").update({ poster_tariff_version: version }).eq("id", tenant.id);
  if (error) return dbFailure(error);
  refresh(slug);
  return done("Recorded.");
}

export async function inviteStaff(slug: string, _: ActionState, form: FormData): Promise<ActionState> {
  const parsed = z.object({ email: username, role: z.enum(["admin", "doctor", "receptionist"]) }).safeParse(Object.fromEntries(form));
  if (!parsed.success) return fail(parsed.error.issues[0].message);
  const { db, tenant, role } = await requireTenant(slug);
  if (role !== "owner") return fail("Only an owner can invite staff.");
  const token = randomBytes(32).toString("hex");
  const { error } = await db.from("invites").insert({ ...parsed.data, tenant_id: tenant.id, token_hash: createHash("sha256").update(token).digest("hex") });
  if (error) return dbFailure(error);
  refresh(slug);
  return done(`Send this link to ${parsed.data.email}. It works for 7 days and is shown only once: ${originFor("app", env.NEXT_PUBLIC_ROOT_DOMAIN)}/invite/${token}`);
}

export async function revokeInvite(slug: string, id: string): Promise<ActionState> {
  const { db, tenant } = await requireTenant(slug);
  const { error } = await db.from("invites").delete().eq("tenant_id", tenant.id).eq("id", id);
  if (error) return dbFailure(error);
  refresh(slug);
  return done("Invitation cancelled.");
}

export async function removeStaff(slug: string, userId: string): Promise<ActionState> {
  const { db, tenant, role } = await requireTenant(slug);
  if (role !== "owner") return fail("Only an owner can remove staff.");
  const { error } = await db.from("memberships").delete().eq("tenant_id", tenant.id).eq("user_id", userId);
  if (error) return dbFailure(error);
  refresh(slug);
  return done("Access removed.");
}

export async function addDomain(slug: string, _: ActionState, form: FormData): Promise<ActionState> {
  const hostname = String(form.get("hostname") ?? "").trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "");
  const root = env.NEXT_PUBLIC_ROOT_DOMAIN.replace(/:\d+$/, "");
  if (!/^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/.test(hostname) || hostname === root || hostname.endsWith(`.${root}`)) return fail("Enter a domain you own, for example drxclinic.com.");
  const { db, tenant, role } = await requireTenant(slug);
  if (role !== "owner") return fail("Only an owner can add a domain.");
  const { error } = await db.from("domains").insert({ tenant_id: tenant.id, hostname });
  if (error) return dbFailure(error);
  refresh(slug);
  return done("Domain added. Create the DNS records below, then verify.");
}

export async function verifyDomain(slug: string, id: string): Promise<ActionState> {
  const { db, tenant, role } = await requireTenant(slug);
  if (role !== "owner") return fail("Only an owner can verify a domain.");
  const { data: domain } = await db.from("domains").select("hostname, verification_token").eq("tenant_id", tenant.id).eq("id", id).maybeSingle();
  if (!domain) return fail("Domain not found.");
  const records = await resolveTxt(`_clinic-verify.${domain.hostname}`).catch(() => [] as string[][]);
  if (!records.some((parts) => parts.join("") === domain.verification_token)) return fail("The TXT record was not found. DNS changes can take a few hours.");
  try {
    await domainProvider()?.attach(domain.hostname);
  } catch (error) {
    console.error("domain_attach_failed", error instanceof Error ? error.message : "unknown");
    return fail("Ownership is confirmed, but the domain could not be connected. Try again later.");
  }
  // verified_at is not writable by tenants, so ownership proof cannot be skipped.
  const { error } = await serviceClient().from("domains").update({ verified_at: new Date().toISOString() }).eq("id", id).eq("tenant_id", tenant.id);
  if (error) return error.code === "23505" ? fail("Another establishment already uses this domain.") : dbFailure(error);
  refresh(slug);
  return done("Domain verified.");
}

export async function removeDomain(slug: string, id: string): Promise<ActionState> {
  const { db, tenant, role } = await requireTenant(slug);
  if (role !== "owner") return fail("Only an owner can remove a domain.");
  const { data, error } = await db.from("domains").delete().eq("tenant_id", tenant.id).eq("id", id).select("hostname, verified_at").maybeSingle();
  if (error) return dbFailure(error);
  if (data?.verified_at) await domainProvider()?.detach(data.hostname).catch((e: Error) => console.error("domain_detach_failed", e.message));
  refresh(slug);
  return done("Domain removed.");
}
