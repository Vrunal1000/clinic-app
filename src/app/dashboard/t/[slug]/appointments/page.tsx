import { ActionForm } from "@/components/action-form";
import { Choice, PageTitle } from "@/components/fields";
import { setAppointmentStatus } from "@/features/compliance/actions";
import { formatDate } from "@/features/storefront/dictionary";
import { requireTenant } from "@/features/tenancy/session";

const STATUSES = { new: "New", contacted: "Contacted", confirmed: "Confirmed", closed: "Closed" };

export default async function AppointmentsPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const { db, tenant } = await requireTenant(slug);
  const { data, error } = await db.from("appointments").select("*").eq("tenant_id", tenant.id).order("created_at", { ascending: false }).limit(100);
  if (error) throw new Error(`Appointments failed: ${error.code}`);
  return (
    <>
      <PageTitle title="Appointment requests">The latest 100 requests from your website. Requests are deleted after 180 days.</PageTitle>
      <ul className="divide-y rounded-lg border">
        {data.length === 0 && <li className="p-4">No requests yet.</li>}
        {data.map((a) => (
          <li key={a.id} className="grid gap-4 p-4 sm:grid-cols-[1fr_14rem]">
            <div>
              <p className="font-medium">{a.name} · <a className="underline" href={`tel:+91${a.phone}`}>{a.phone}</a></p>
              <p className="text-sm text-muted-foreground">
                {a.kind === "callback" ? "Callback" : "Appointment"} · {a.preferred_date ? formatDate(a.preferred_date, "en") : "Any date"} · {a.preferred_time === "any" ? "any time" : a.preferred_time}
              </p>
              <p className="text-sm text-muted-foreground">Received {formatDate(a.created_at, "en")}</p>
              <a className="text-sm underline" href={`https://wa.me/91${a.phone}`} target="_blank" rel="noopener noreferrer">Open WhatsApp</a>
            </div>
            <ActionForm key={a.status} action={setAppointmentStatus.bind(null, slug, a.id)} submit="Update" variant="outline">
              <Choice label="Status" name="status" options={STATUSES} defaultValue={a.status} />
            </ActionForm>
          </li>
        ))}
      </ul>
    </>
  );
}
