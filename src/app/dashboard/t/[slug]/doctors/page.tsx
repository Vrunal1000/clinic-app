import { ActionForm } from "@/components/action-form";
import { Area, Field, PageTitle } from "@/components/fields";
import { savePractitioner, setPractitionerActive } from "@/features/compliance/actions";
import type { Storefront } from "@/features/storefront/data";
import { requireTenant } from "@/features/tenancy/session";

type Doctor = Storefront["practitioners"][number] & { active: boolean };

const DoctorFields = ({ d }: { d?: Doctor }) => (
  <>
    <div className="grid gap-4 sm:grid-cols-2">
      <Field label="Name" name="name" defaultValue={d?.name} required maxLength={160} />
      <Field label="Qualification" name="qualification" defaultValue={d?.qualification} required maxLength={240} />
      <Field label="Medical council" name="council" defaultValue={d?.council ?? "Maharashtra Medical Council"} required maxLength={160} />
      <Field label="Registration number" name="registration_number" defaultValue={d?.registration_number} required maxLength={80} />
      <Field label="Speciality" name="speciality" defaultValue={d?.speciality} maxLength={120} />
    </div>
    <Area label="Schedule, one line each" name="schedule" placeholder="Mon to Fri: 9 am to 1 pm" defaultValue={d?.schedule.map((s) => `${s.days}: ${s.hours}`).join("\n")} />
  </>
);

export default async function DoctorsPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const { db, tenant, isManager } = await requireTenant(slug);
  const { data, error } = await db.from("practitioners").select("*").eq("tenant_id", tenant.id).order("sort_order").order("name").returns<Doctor[]>();
  if (error) throw new Error(`Doctors failed: ${error.code}`);
  return (
    <>
      <PageTitle title="Doctors">Names, qualifications and registration numbers must also be displayed on your premises.</PageTitle>
      <ul className="mb-8 divide-y rounded-lg border">
        {data.length === 0 && <li className="p-4">No doctors yet.</li>}
        {data.map((d) => (
          <li key={d.id} className="space-y-3 p-4">
            <p className="font-medium">{d.name}{!d.active && " (hidden)"}</p>
            <p className="text-sm text-muted-foreground">{d.qualification} · {d.council} · {d.registration_number}</p>
            {isManager && (
              <>
                <details><summary className="cursor-pointer text-sm underline">Edit</summary>
                  <ActionForm className="mt-4" action={savePractitioner.bind(null, slug, d.id)} submit="Save doctor"><DoctorFields d={d} /></ActionForm></details>
                <ActionForm action={setPractitionerActive.bind(null, slug, d.id, !d.active)} submit={d.active ? "Hide from website" : "Show on website"} variant="outline" />
              </>
            )}
          </li>
        ))}
      </ul>
      {isManager && <><h2 className="mb-4 text-lg font-semibold">Add a doctor</h2><ActionForm action={savePractitioner.bind(null, slug, null)} submit="Add doctor" resetOnSuccess><DoctorFields /></ActionForm></>}
    </>
  );
}
