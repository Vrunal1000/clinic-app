import { ActionForm } from "@/components/action-form";
import { PageTitle } from "@/components/fields";
import { markPosterPrinted } from "@/features/tenancy/admin-actions";
import { requireTenant } from "@/features/tenancy/session";

const POSTERS = [["rates", "Rate list", "All published rates in three languages, with a QR code to your website."], ["rights", "Patient rights", "The rights listed in section 13 of the Bill, in three languages."], ["doctors", "Doctors", "Names, qualifications and registration numbers."]];

export default async function PostersPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const { db, tenant, isManager } = await requireTenant(slug);
  const { data: live } = await db.from("tariff_versions").select("version").eq("tenant_id", tenant.id).eq("status", "published").maybeSingle();
  const stale = live && tenant.poster_tariff_version !== live.version;
  return (
    <>
      <PageTitle title="Reception posters">Print these for a visible place on your premises. Display your registration certificate beside them.</PageTitle>
      {stale && (
        <div className="mb-6 rounded-lg border border-amber-700 p-4">
          <p className="mb-3">{tenant.poster_tariff_version ? `The poster on display shows version ${tenant.poster_tariff_version}. Version ${live.version} is now live.` : `Print and display the poster for version ${live.version}.`}</p>
          {isManager && <ActionForm action={markPosterPrinted.bind(null, slug, live.version)} submit={`Version ${live.version} is on display`} variant="outline" />}
        </div>
      )}
      <ul className="divide-y rounded-lg border">
        {POSTERS.map(([id, title, text]) => (
          <li key={id} className="p-4"><h2 className="font-semibold">{title}</h2><p className="text-sm text-muted-foreground">{text}</p>
            {id === "rates" && !live ? <p className="mt-2 text-sm">Publish your rates first.</p> : (
              <p className="mt-2 flex flex-wrap gap-4"><a className="underline" href={`/pdf/${slug}/poster/${id}?format=a3`}>Download A3 PDF</a><a className="underline" href={`/pdf/${slug}/poster/${id}?format=a4`}>Download A4 PDF</a><a className="underline" target="_blank" href={`/print/${slug}/poster/${id}`}>Preview</a></p>)}</li>
        ))}
      </ul>
    </>
  );
}
