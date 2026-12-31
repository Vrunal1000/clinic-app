import { ActionForm } from "@/components/action-form";
import { Choice, Field, PageTitle } from "@/components/fields";
import { saveRegistration } from "@/features/compliance/actions";
import { REGISTRATION_LABELS } from "@/features/tenancy/options";
import { requireTenant } from "@/features/tenancy/session";
import { env } from "@/lib/env";

export default async function RegistrationPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const { db, tenant } = await requireTenant(slug);
  const { data: r, error } = await db.from("registrations").select("*").eq("tenant_id", tenant.id).eq("is_current", true).maybeSingle();
  if (error) throw new Error(`Registration failed: ${error.code}`);
  return (
    <>
      <PageTitle title="Registration">The certificate you upload is public. Do not include patient or personal documents.</PageTitle>
      <ActionForm action={saveRegistration.bind(null, slug)} submit="Save registration" className="max-w-xl">
        <Choice label="Type" name="kind" options={REGISTRATION_LABELS} defaultValue={r?.kind} />
        <Field label="Registration number" name="number" defaultValue={r?.number} required maxLength={100} />
        <Field label="Issued on" name="issued_on" type="date" defaultValue={r?.issued_on} required />
        <Field label="Expires on" name="expires_on" type="date" defaultValue={r?.expires_on} required />
        <Field label="Certificate" name="certificate" type="file" accept="application/pdf,image/png,image/jpeg" hint="PDF, PNG or JPEG, up to 5 MB. Leave empty to keep the current file." />
        {r?.certificate_path && <p className="text-sm"><a className="underline" target="_blank" rel="noreferrer" href={`${env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/public/certificates/${r.certificate_path}`}>View current certificate</a></p>}
      </ActionForm>
    </>
  );
}
