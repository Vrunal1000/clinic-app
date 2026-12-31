import { ActionForm } from "@/components/action-form";
import { Choice, Field, PageTitle } from "@/components/fields";
import { formatDate } from "@/features/storefront/dictionary";
import { addDomain, inviteStaff, removeDomain, removeStaff, revokeInvite, verifyDomain } from "@/features/tenancy/admin-actions";
import { requireTenant } from "@/features/tenancy/session";
import { env } from "@/lib/env";
import { serviceClient } from "@/lib/supabase/server";

export default async function SettingsPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const { db, tenant, role, user } = await requireTenant(slug);
  if (role !== "owner") return <PageTitle title="Staff and domains">Only an owner can manage staff and domains.</PageTitle>;

  const [members, invites, domains] = await Promise.all([
    db.from("memberships").select("user_id, role").eq("tenant_id", tenant.id),
    db.from("invites").select("id, email, role, expires_at").eq("tenant_id", tenant.id).is("accepted_at", null),
    db.from("domains").select("*").eq("tenant_id", tenant.id).order("created_at"),
  ]);
  if (members.error || invites.error || domains.error) throw new Error("Settings could not be loaded");
  // Emails live in the auth schema; look up only the members RLS already returned.
  const admin = serviceClient().auth.admin;
  const staff = await Promise.all(members.data.map(async (m) => ({ ...m, email: (await admin.getUserById(m.user_id)).data.user?.email ?? "Unknown" })));

  return (
    <>
      <PageTitle title="Staff and domains">{`Plan: ${tenant.plan}${tenant.plan_expires_at ? `, until ${formatDate(tenant.plan_expires_at, "en")}` : ""}`}</PageTitle>
      <section className="mb-10"><h2 className="mb-3 text-lg font-semibold">Staff</h2>
        <ul className="mb-4 divide-y rounded-lg border">
          {staff.map((m) => <li key={m.user_id} className="flex items-center justify-between gap-4 p-4"><span className="break-all">{m.email} <span className="text-muted-foreground">({m.role})</span></span>
            {m.user_id !== user.id && <ActionForm action={removeStaff.bind(null, slug, m.user_id)} submit="Remove" variant="outline" confirm={`Remove access for ${m.email}?`} />}</li>)}
          {invites.data.map((i) => <li key={i.id} className="flex items-center justify-between gap-4 p-4"><span className="break-all">{i.email} <span className="text-muted-foreground">({i.role}, invited until {formatDate(i.expires_at, "en")})</span></span>
            <ActionForm action={revokeInvite.bind(null, slug, i.id)} submit="Cancel" variant="outline" /></li>)}
        </ul>
        <ActionForm action={inviteStaff.bind(null, slug)} submit="Create invitation link" className="max-w-md [&_p]:break-all">
          <Field label="Email" name="email" type="email" required /><Choice label="Role" name="role" options={{ receptionist: "Receptionist", doctor: "Doctor", admin: "Admin" }} />
        </ActionForm></section>
      <section><h2 className="mb-1 text-lg font-semibold">Custom domains</h2>
        <p className="mb-3 text-muted-foreground">Your site is always available at {slug}.{env.NEXT_PUBLIC_ROOT_DOMAIN}.</p>
        <ul className="mb-4 space-y-4">
          {domains.data.map((d) => (
            <li key={d.id} className="space-y-3 rounded-lg border p-4"><p className="font-medium">{d.hostname} {d.verified_at ? "(verified)" : "(not verified)"}</p>
              {!d.verified_at && <><dl className="text-sm break-all"><dt className="text-muted-foreground">Add a TXT record named</dt><dd><code>_clinic-verify.{d.hostname}</code></dd><dt className="text-muted-foreground">with the value</dt><dd><code>{d.verification_token}</code></dd></dl>
                <ActionForm action={verifyDomain.bind(null, slug, d.id)} submit="Verify" /></>}
              <ActionForm action={removeDomain.bind(null, slug, d.id)} submit="Remove domain" variant="outline" confirm={`Remove ${d.hostname}?`} /></li>
          ))}
        </ul>
        <ActionForm action={addDomain.bind(null, slug)} submit="Add domain" className="max-w-md" resetOnSuccess><Field label="Domain" name="hostname" placeholder="drxclinic.com" required /></ActionForm></section>
    </>
  );
}
