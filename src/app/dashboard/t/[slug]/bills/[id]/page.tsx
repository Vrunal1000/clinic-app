import { ActionForm } from "@/components/action-form";
import { Area, Choice, Field, PageTitle } from "@/components/fields";
import { addEmergencyLine, addEstimateLine, addTariffLine, cancelBill, finalizeBill, reissueBill, removeBillLine, setDiscount } from "@/features/billing/actions";
import { getBill, sum } from "@/features/billing/data";
import type { TariffItem } from "@/features/storefront/data";
import { requireTenant } from "@/features/tenancy/session";
import { formatRupees } from "@/lib/money";

const KIND = { tariff: "Listed rate", additional: "Consented estimate", emergency: "Emergency" };

export default async function BillPage({ params }: { params: Promise<{ slug: string; id: string }> }) {
  const { slug, id } = await params;
  const { db, tenant, isManager } = await requireTenant(slug);
  const { bill, lines } = await getBill(db, tenant.id, id);
  const draft = bill.status === "draft";
  const [{ data: items }, { data: consented }] = draft
    ? await Promise.all([
        db.from("tariff_items").select("*").eq("version_id", bill.tariff_version_id).order("category").order("sort_order").returns<TariffItem[]>(),
        db.from("estimates").select("id, number, patient_name, estimate_lines(id, description, quantity, unit_price_paise)")
          .eq("tenant_id", tenant.id).eq("status", "consented").order("decided_at", { ascending: false }).limit(50)
          .returns<{ id: string; number: number; patient_name: string; estimate_lines: { id: string; description: string; quantity: number; unit_price_paise: number }[] }[]>(),
      ])
    : [{ data: [] as TariffItem[] }, { data: [] }];
  const subtotal = sum(lines);
  const estimateOptions = Object.fromEntries((consented ?? []).flatMap((e) => e.estimate_lines.map((l) => [l.id, `Estimate ${e.number}, ${e.patient_name}: ${l.description} (${formatRupees(l.unit_price_paise)}, up to ${l.quantity})`])));

  return (
    <>
      <PageTitle title={bill.number ? `Bill ${bill.number}` : "Draft bill"}>{[bill.patient_name, bill.patient_phone, bill.practitioner_name].filter(Boolean).join(" · ")}</PageTitle>
      {bill.status === "cancelled" && <p className="mb-4 font-medium text-red-700">Cancelled: {bill.cancel_reason}</p>}
      <table className="mb-6 w-full text-left text-sm">
        <thead><tr className="border-b"><th className="py-2">Item</th><th className="text-right">Qty</th><th className="text-right">Rate</th><th className="text-right">Amount</th>{draft && <th><span className="sr-only">Remove</span></th>}</tr></thead>
        <tbody>
          {lines.map((l) => (
            <tr key={l.id} className="border-b align-top">
              <td className="py-3">{l.description}<span className="block text-muted-foreground">{KIND[l.kind]}{l.emergency_reason && `: ${l.emergency_reason}`}</span></td>
              <td className="py-3 text-right">{l.quantity}</td><td className="py-3 text-right tabular-nums">{formatRupees(l.unit_price_paise)}</td>
              <td className="py-3 text-right tabular-nums">{formatRupees(l.amount_paise)}</td>
              {draft && <td className="py-2 pl-4"><ActionForm action={removeBillLine.bind(null, slug, l.id)} submit="Remove" variant="outline" /></td>}
            </tr>
          ))}
        </tbody>
      </table>
      <dl className="mb-8 ml-auto max-w-xs space-y-1">
        <div className="flex justify-between"><dt>Subtotal</dt><dd>{formatRupees(subtotal)}</dd></div>
        <div className="flex justify-between"><dt>Discount</dt><dd>{formatRupees(bill.discount_paise)}</dd></div>
        <div className="flex justify-between text-lg font-semibold"><dt>Total</dt><dd>{formatRupees(Math.max(0, subtotal - bill.discount_paise))}</dd></div>
      </dl>

      {draft ? (
        <div className="space-y-8">
          <section className="rounded-lg border p-4"><h2 className="mb-4 font-semibold">Add a listed service</h2>
            <ActionForm action={addTariffLine.bind(null, slug, id)} submit="Add service" resetOnSuccess>
              <Choice label="Service" name="item" options={Object.fromEntries((items ?? []).map((i) => [i.id, `${i.name_en} (${formatRupees(i.price_paise)})`]))} />
              <div className="grid gap-4 sm:grid-cols-2"><Field label="Quantity" name="quantity" type="number" min={1} defaultValue={1} required />
                <Field label="Lower price, optional" name="price" inputMode="decimal" hint="Leave empty to use the displayed rate" /></div>
            </ActionForm></section>
          <details className="rounded-lg border p-4"><summary className="cursor-pointer font-semibold">Add an additional charge from an estimate</summary>
            {Object.keys(estimateOptions).length === 0
              ? <p className="mt-4">No consented estimates. <a className="underline" href={`/t/${slug}/estimates`}>Create an estimate</a> and record consent first.</p>
              : <ActionForm className="mt-4" action={addEstimateLine.bind(null, slug, id)} submit="Add charge" resetOnSuccess>
                  <Choice label="Consented item" name="line" options={estimateOptions} /><Field label="Quantity" name="quantity" type="number" min={1} defaultValue={1} required /></ActionForm>}
          </details>
          <details className="rounded-lg border p-4"><summary className="cursor-pointer font-semibold">Add an emergency charge</summary>
            <p className="mt-2 text-sm text-muted-foreground">Use this only when treatment could not wait for an estimate. The reason is printed on the bill.</p>
            <ActionForm className="mt-4" action={addEmergencyLine.bind(null, slug, id)} submit="Add emergency charge" resetOnSuccess>
              <Field label="Service" name="description" required maxLength={300} />
              <div className="grid gap-4 sm:grid-cols-2"><Field label="Quantity" name="quantity" type="number" min={1} defaultValue={1} required /><Field label="Price in rupees" name="price" inputMode="decimal" required /></div>
              <Area label="Why was this an emergency?" name="emergency_reason" required minLength={5} maxLength={1000} />
            </ActionForm></details>
          <ActionForm action={setDiscount.bind(null, slug, id)} submit="Save discount" variant="outline" className="max-w-xs"><Field label="Discount in rupees" name="discount" inputMode="decimal" defaultValue={String(bill.discount_paise / 100)} /></ActionForm>
          {lines.length > 0 && <ActionForm action={finalizeBill.bind(null, slug, id)} submit="Finalise bill" confirm="Finalise this bill? It cannot be edited afterwards." />}
        </div>
      ) : (
        <div className="space-y-6">
          <p className="flex flex-wrap gap-4"><a className="underline" href={`/pdf/${slug}/bill/${id}?format=a4`}>Download A4 PDF</a><a className="underline" href={`/pdf/${slug}/bill/${id}?format=thermal`}>Download thermal PDF</a>
            <a className="underline" target="_blank" href={`/print/${slug}/bill/${id}?format=a4`}>Open to print</a></p>
          {bill.status === "finalized" && isManager && <ActionForm className="max-w-md" action={cancelBill.bind(null, slug, id)} submit="Cancel bill" variant="destructive" confirm="Cancel this bill?"><Field label="Reason for cancelling" name="reason" required minLength={3} maxLength={500} /></ActionForm>}
          {bill.status === "cancelled" && <ActionForm action={reissueBill.bind(null, slug, id)} submit="Create replacement bill" />}
        </div>
      )}
    </>
  );
}
