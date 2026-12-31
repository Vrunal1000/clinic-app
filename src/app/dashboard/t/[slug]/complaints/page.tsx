import { ActionForm } from "@/components/action-form";
import { Area, Choice, Field, PageTitle } from "@/components/fields";
import { addComplaint, updateComplaint } from "@/features/compliance/actions";
import { formatDate } from "@/features/storefront/dictionary";
import { requireTenant } from "@/features/tenancy/session";

const STATUSES = { open: "Open", in_progress: "In progress", resolved: "Resolved" };

export default async function ComplaintsPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const { db, tenant } = await requireTenant(slug);
  const { data, error } = await db.from("complaints").select("*").eq("tenant_id", tenant.id).order("number", { ascending: false }).limit(100);
  if (error) throw new Error(`Complaints failed: ${error.code}`);
  return (
    <>
      <PageTitle title="Complaint register">Patients have a right to record a complaint. Entries are numbered and cannot be deleted.</PageTitle>
      <details className="mb-8 rounded-lg border p-4"><summary className="cursor-pointer font-medium">Record a complaint</summary>
        <ActionForm className="mt-4" action={addComplaint.bind(null, slug)} submit="Record complaint" resetOnSuccess>
          <Field label="Name" name="complainant_name" required maxLength={160} />
          <Field label="Phone" name="phone" type="tel" maxLength={30} />
          <Area label="Complaint" name="details" required minLength={5} maxLength={4000} />
        </ActionForm></details>
      <ul className="divide-y rounded-lg border">
        {data.length === 0 && <li className="p-4">No complaints recorded.</li>}
        {data.map((c) => (
          <li key={c.id} className="space-y-3 p-4">
            <p className="font-medium">No. {c.number}: {c.complainant_name}{c.phone && ` · ${c.phone}`}</p>
            <p className="text-sm text-muted-foreground">{formatDate(c.received_at, "en")} · {STATUSES[c.status as keyof typeof STATUSES]}</p>
            <p className="whitespace-pre-line">{c.details}</p>
            <ActionForm key={`${c.status}${c.resolution}`} action={updateComplaint.bind(null, slug, c.id)} submit="Update" variant="outline">
              <Choice label="Status" name="status" options={STATUSES} defaultValue={c.status} />
              <Area label="Action taken" name="resolution" defaultValue={c.resolution} maxLength={4000} />
            </ActionForm>
          </li>
        ))}
      </ul>
    </>
  );
}
