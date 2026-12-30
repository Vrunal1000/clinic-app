import { ActionForm } from "@/components/action-form";
import { Area, Field, PageTitle } from "@/components/fields";
import { createEstimate } from "@/features/billing/actions";
import type { Estimate } from "@/features/billing/data";
import { formatDate } from "@/features/storefront/dictionary";
import { requireTenant } from "@/features/tenancy/session";

const STATUS = { draft: "Draft", issued: "Waiting for decision", consented: "Consented", declined: "Declined" };

export default async function EstimatesPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const { db, tenant } = await requireTenant(slug);
  const { data, error } = await db.from("estimates").select("*").eq("tenant_id", tenant.id).order("created_at", { ascending: false }).limit(100).returns<Estimate[]>();
  if (error) throw new Error(`Estimates failed: ${error.code}`);
  return (
    <>
      <PageTitle title="Estimates">Give a written estimate and record consent before adding a charge that is not on your rate list.</PageTitle>
      <section className="mb-8 rounded-lg border p-4"><h2 className="mb-4 font-semibold">New estimate</h2>
        <ActionForm action={createEstimate.bind(null, slug)} submit="Start estimate">
          <div className="grid gap-4 sm:grid-cols-2"><Field label="Patient name" name="patient_name" required maxLength={160} /><Field label="Phone" name="patient_phone" type="tel" maxLength={30} /></div>
          <Area label="Why is the additional charge needed?" name="reason" required minLength={3} maxLength={1000} />
        </ActionForm></section>
      <ul className="divide-y rounded-lg border">
        {data.length === 0 && <li className="p-4">No estimates yet.</li>}
        {data.map((e) => <li key={e.id}><a className="block p-4 hover:bg-muted" href={`/t/${slug}/estimates/${e.id}`}><span className="font-medium">{e.number ? `Estimate ${e.number}` : "Draft"}: {e.patient_name}</span>
          <span className="block text-sm text-muted-foreground">{formatDate(e.created_at, "en")} · {STATUS[e.status]}</span></a></li>)}
      </ul>
    </>
  );
}
