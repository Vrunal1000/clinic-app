import { ActionForm } from "@/components/action-form";
import { Field, PageTitle } from "@/components/fields";
import { createBill } from "@/features/billing/actions";
import type { Bill } from "@/features/billing/data";
import { formatDate } from "@/features/storefront/dictionary";
import { requireTenant } from "@/features/tenancy/session";
import { formatRupees } from "@/lib/money";

export default async function BillsPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const { db, tenant } = await requireTenant(slug);
  const [{ data, error }, { data: doctors }] = await Promise.all([
    db.from("bills").select("*").eq("tenant_id", tenant.id).order("created_at", { ascending: false }).limit(100).returns<Bill[]>(),
    db.from("practitioners").select("name").eq("tenant_id", tenant.id).eq("active", true),
  ]);
  if (error) throw new Error(`Bills failed: ${error.code}`);
  return (
    <>
      <PageTitle title="Bills">Listed services cannot be billed above the published rate.</PageTitle>
      <section className="mb-8 rounded-lg border p-4">
        <h2 className="mb-4 font-semibold">New bill</h2>
        <ActionForm action={createBill.bind(null, slug)} submit="Start bill">
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="Patient name" name="patient_name" required maxLength={160} />
            <Field label="Phone" name="patient_phone" type="tel" maxLength={30} />
            <Field label="Doctor" name="practitioner_name" list="doctors" maxLength={160} />
            <datalist id="doctors">{doctors?.map((d) => <option key={d.name} value={d.name} />)}</datalist>
          </div>
        </ActionForm>
      </section>
      <ul className="divide-y rounded-lg border">
        {data.length === 0 && <li className="p-4">No bills yet.</li>}
        {data.map((b) => (
          <li key={b.id}><a href={`/t/${slug}/bills/${b.id}`} className="flex justify-between gap-4 p-4 hover:bg-muted">
            <span><span className="font-medium">{b.number ? `Bill ${b.number}` : "Draft"}: {b.patient_name}</span>
              <span className="block text-sm text-muted-foreground">{formatDate(b.created_at, "en")}{b.status === "cancelled" && " · Cancelled"}</span></span>
            {b.number && <strong className="tabular-nums">{formatRupees(b.total_paise)}</strong>}</a></li>
        ))}
      </ul>
    </>
  );
}
