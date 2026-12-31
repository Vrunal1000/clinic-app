import { ActionForm } from "@/components/action-form";
import { Choice, Field, PageTitle } from "@/components/fields";
import { addEstimateItem, decideEstimate, issueEstimate, removeEstimateItem } from "@/features/billing/actions";
import { getEstimate, sum } from "@/features/billing/data";
import { formatDate } from "@/features/storefront/dictionary";
import { requireTenant } from "@/features/tenancy/session";
import { formatRupees } from "@/lib/money";

export default async function EstimatePage({ params }: { params: Promise<{ slug: string; id: string }> }) {
  const { slug, id } = await params;
  const { db, tenant } = await requireTenant(slug);
  const { estimate: e, lines } = await getEstimate(db, tenant.id, id);
  const draft = e.status === "draft";
  return (
    <>
      <PageTitle title={e.number ? `Estimate ${e.number}` : "Draft estimate"}>{`${e.patient_name}: ${e.reason}`}</PageTitle>
      <ul className="mb-4 divide-y rounded-lg border">
        {lines.length === 0 && <li className="p-4">No items yet.</li>}
        {lines.map((l) => <li key={l.id} className="flex items-center justify-between gap-4 p-4"><span>{l.description}<span className="block text-sm text-muted-foreground">{l.quantity} × {formatRupees(l.unit_price_paise)}</span></span>
          <span className="flex items-center gap-4"><strong>{formatRupees(l.quantity * l.unit_price_paise)}</strong>{draft && <ActionForm action={removeEstimateItem.bind(null, slug, l.id)} submit="Remove" variant="outline" />}</span></li>)}
      </ul>
      <p className="mb-8 text-right text-lg font-semibold">Estimated total: {formatRupees(sum(lines))}</p>
      {draft && (
        <div className="space-y-8">
          <ActionForm action={addEstimateItem.bind(null, slug, id)} submit="Add item" variant="outline" resetOnSuccess>
            <Field label="Item" name="description" required maxLength={300} />
            <div className="grid gap-4 sm:grid-cols-2"><Field label="Quantity" name="quantity" type="number" min={1} defaultValue={1} required /><Field label="Price in rupees" name="price" inputMode="decimal" required /></div>
          </ActionForm>
          {lines.length > 0 && <ActionForm action={issueEstimate.bind(null, slug, id)} submit="Issue estimate" confirm="Issue this estimate? Items cannot be changed afterwards." />}
        </div>
      )}
      {!draft && <p className="mb-6 flex gap-4"><a className="underline" href={`/pdf/${slug}/estimate/${id}?format=a4`}>Download PDF</a><a className="underline" target="_blank" href={`/print/${slug}/estimate/${id}`}>Open to print</a></p>}
      {e.status === "issued" && (
        <section className="rounded-lg border p-4"><h2 className="mb-4 font-semibold">Record the decision</h2>
          <ActionForm action={decideEstimate.bind(null, slug, id)} submit="Save decision" confirm="Save this decision? It cannot be changed.">
            <Choice label="Decision" name="decision" options={{ consented: "Consented", declined: "Declined" }} />
            <Field label="Name of the person deciding" name="name" defaultValue={e.patient_name} required minLength={2} maxLength={160} />
            <Field label="Relationship to patient" name="relation" defaultValue="Self" required maxLength={80} />
            <Choice label="How was it recorded?" name="method" options={{ signed_paper: "Signed on the printed estimate", signed_screen: "Signed on another device" }} />
          </ActionForm></section>
      )}
      {e.decided_at && <p>{e.status === "consented" ? "Consent given" : "Declined"} by {e.consent_name} ({e.consent_relation}) on {formatDate(e.decided_at, "en")}. Keep the signed copy with your records.</p>}
    </>
  );
}
