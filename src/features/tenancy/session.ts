import "server-only";
import { notFound, redirect } from "next/navigation";
import { cache } from "react";
import type { Storefront } from "@/features/storefront/data";
import { userClient } from "@/lib/supabase/server";

export type Role = "owner" | "admin" | "doctor" | "receptionist";

export type Tenant = Storefront["tenant"] & {
  published: boolean;
  plan: "trial" | "starter" | "practice" | "hospital";
  plan_expires_at: string | null;
  poster_tariff_version: number | null;
};

export const requireUser = cache(async () => {
  const db = await userClient();
  const { data } = await db.auth.getUser();
  if (!data.user) redirect("/login");
  return { db, user: data.user };
});

/** Loads a tenant the signed-in user belongs to. RLS hides every other tenant. */
export const requireTenant = cache(async (slug: string) => {
  const { db, user } = await requireUser();
  const { data: tenant, error } = await db.from("tenants").select("*").eq("slug", slug).maybeSingle<Tenant>();
  if (error) throw new Error(`Tenant lookup failed: ${error.code}`);
  if (!tenant) notFound();
  const { data: membership } = await db.from("memberships").select("role")
    .eq("tenant_id", tenant.id).eq("user_id", user.id).maybeSingle<{ role: Role }>();
  if (!membership) notFound();
  return { db, user, tenant, role: membership.role, isManager: membership.role === "owner" || membership.role === "admin" };
});
