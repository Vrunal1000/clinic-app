import { ActionForm } from "@/components/action-form";
import { Choice, Field, PageTitle } from "@/components/fields";
import { deleteRate, publishTariff, saveRate } from "@/features/compliance/actions";
import type { TariffItem } from "@/features/storefront/data";
import { UNIT_NAMES } from "@/features/tariff/units";
import { CATEGORY_LABELS } from "@/features/tenancy/options";
import { requireTenant } from "@/features/tenancy/session";
import { formatRupees } from "@/lib/money";

const UNITS = { "": "No unit", ...Object.fromEntries(Object.keys(UNIT_NAMES).map((u) => [u, u])) };

const RateFields = ({ i }: { i?: TariffItem }) => (
  <div className="grid gap-4 sm:grid-cols-2">
    <Choice label="Category" name="category" options={CATEGORY_LABELS} defaultValue={i?.category} />
    <Field label="Code" name="code" defaultValue={i?.code} required maxLength={40} hint="Your own short code, for example OPD-1" />
    <Field label="Name in English" name="name_en" defaultValue={i?.name_en} required maxLength={200} />
    <Field label="Name in Marathi" name="name_mr" lang="mr" defaultValue={i?.name_mr} maxLength={200} />
    <Field label="Name in Hindi" name="name_hi" lang="hi" defaultValue={i?.name_hi} maxLength={200} />
    <Field label="Rate in rupees" name="price" inputMode="decimal" defaultValue={i ? String(i.price_paise / 100) : undefined} required />
    <Choice label="Unit" name="unit" options={UNITS} defaultValue={i?.unit} />
  </div>
);

export default async function RatesPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const { db, tenant, isManager } = await requireTenant(slug);
  const { data: versions, error } = await db.from("tariff_versions").select("id, version, status, published_at")
    .eq("tenant_id", tenant.id).in("status", ["draft", "published"]);
  if (error) throw new Error(`Rates failed: ${error.code}`);
  const draft = versions.find((v) => v.status === "draft");
  const live = versions.find((v) => v.status === "published");
  const { data: rows, error: itemError } = await db.from("tariff_items").select("*").in("version_id", versions.map((v) => v.id))
    .order("category").order("sort_order").order("name_en").returns<(TariffItem & { version_id: string })[]>();
  if (itemError) throw new Error(`Rates failed: ${itemError.code}`);

  const items = rows.filter((r) => r.version_id === draft?.id);
  const key = (r: TariffItem) => JSON.stringify([r.category, r.code, r.name_en, r.name_mr, r.name_hi, r.unit, r.price_paise]);
  const liveKeys = new Set(rows.filter((r) => r.version_id === live?.id).map(key));
  const changed = items.length !== liveKeys.size || items.some((i) => !liveKeys.has(key(i)));
  const untranslated = items.filter((i) => !i.name_mr || !i.name_hi).length;

  return (
    <>
      <PageTitle title="Rates">{live ? `Version ${live.version} is live. Changes stay in a draft until you publish.` : "No rates are published yet."}</PageTitle>
      {isManager && (
        <div className="mb-6 rounded-lg border p-4">
          <p className="mb-3">{untranslated > 0 ? `${untranslated} rates need a Marathi or Hindi name before you can publish.` : changed ? "The draft has changes that are not live." : "The draft matches the live rates."}</p>
          {changed && untranslated === 0 && <ActionForm action={publishTariff.bind(null, slug)} submit="Publish rates" confirm="Publish these rates? Unfinished bills will need to be recreated, and reception posters reprinted." />}
        </div>
      )}
      <ul className="mb-8 divide-y rounded-lg border">
        {items.length === 0 && <li className="p-4">No rates yet.</li>}
        {items.map((i) => (
          <li key={i.id} className="p-4">
            <div className="flex justify-between gap-4">
              <div><p className="font-medium">{i.name_en}</p><p className="text-sm text-muted-foreground">{CATEGORY_LABELS[i.category]} · {i.code}{i.unit && ` · ${i.unit}`}</p>
                <p className="text-sm"><span lang="mr">{i.name_mr || "Marathi name missing"}</span> · <span lang="hi">{i.name_hi || "Hindi name missing"}</span></p></div>
              <strong className="whitespace-nowrap tabular-nums">{formatRupees(i.price_paise)}</strong>
            </div>
            {isManager && (
              <details className="mt-2"><summary className="cursor-pointer text-sm underline">Edit</summary>
                <ActionForm className="mt-4" action={saveRate.bind(null, slug, i.id)} submit="Save rate"><RateFields i={i} /></ActionForm>
                <ActionForm className="mt-4" action={deleteRate.bind(null, slug, i.id)} submit="Remove" variant="destructive" confirm={`Remove ${i.name_en} from the draft?`} /></details>
            )}
          </li>
        ))}
      </ul>
      {isManager && <><h2 className="mb-4 text-lg font-semibold">Add a rate</h2><ActionForm action={saveRate.bind(null, slug, null)} submit="Add rate" resetOnSuccess><RateFields /></ActionForm></>}
    </>
  );
}
