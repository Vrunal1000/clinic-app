import { ActionForm } from "@/components/action-form";
import { signOut } from "@/features/tenancy/actions";
import { requireTenant } from "@/features/tenancy/session";
import { env } from "@/lib/env";
import { originFor } from "@/lib/hosts";

const LINKS: [string, string][] = [
  ["", "Overview"], ["/appointments", "Appointments"], ["/bills", "Bills"], ["/estimates", "Estimates"], ["/complaints", "Complaints"],
  ["/rates", "Rates"], ["/doctors", "Doctors"], ["/registration", "Registration"], ["/profile", "Profile"], ["/posters", "Posters"], ["/settings", "Staff and domains"],
];

export default async function TenantLayout({ children, params }: { children: React.ReactNode; params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const { tenant, role, user } = await requireTenant(slug);
  return (
    <div className="md:grid md:min-h-dvh md:grid-cols-[14rem_1fr]">
      <aside className="border-b bg-muted/40 p-4 md:border-r md:border-b-0">
        <p className="font-semibold">{tenant.name_en}</p>
        <p className="text-sm break-all text-muted-foreground">{user.email} ({role})</p>
        <a className="mt-2 inline-block text-sm underline" href={originFor(slug, env.NEXT_PUBLIC_ROOT_DOMAIN)} target="_blank" rel="noreferrer">
          {tenant.published ? "View website" : "Website is hidden"}
        </a>
        <nav aria-label="Dashboard" className="mt-4">
          <ul className="flex flex-wrap gap-1 md:block">
            {LINKS.map(([path, label]) => <li key={path}><a className="block rounded px-2 py-1.5 text-sm hover:bg-muted" href={`/t/${slug}${path}`}>{label}</a></li>)}
          </ul>
        </nav>
        <ActionForm action={signOut} submit="Sign out" variant="outline" className="mt-4" />
      </aside>
      <main className="min-w-0 max-w-5xl p-4 md:p-8">{children}</main>
    </div>
  );
}
