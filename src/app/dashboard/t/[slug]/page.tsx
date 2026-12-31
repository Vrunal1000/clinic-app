import { ActionForm } from "@/components/action-form";
import { PageTitle } from "@/components/fields";
import { setPublished } from "@/features/compliance/actions";
import { MAX_PENALTY, penaltyCategory, registrationStatus, todayInIndia } from "@/features/compliance/rules";
import { requireTenant } from "@/features/tenancy/session";
import { formatRupees } from "@/lib/money";

export default async function OverviewPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const { db, tenant, isManager } = await requireTenant(slug);
  const own = { count: "exact" as const, head: true };
  const [registration, doctors, published, appointments, complaints] = await Promise.all([
    db.from("registrations").select("kind, expires_on, certificate_path").eq("tenant_id", tenant.id).eq("is_current", true).maybeSingle(),
    db.from("practitioners").select("id", own).eq("tenant_id", tenant.id).eq("active", true),
    db.from("tariff_versions").select("version").eq("tenant_id", tenant.id).eq("status", "published").maybeSingle(),
    db.from("appointments").select("id", own).eq("tenant_id", tenant.id).eq("status", "new"),
    db.from("complaints").select("id", own).eq("tenant_id", tenant.id).neq("status", "resolved"),
  ]);
  const failed = [registration, doctors, published, appointments, complaints].find((r) => r.error);
  if (failed?.error) throw new Error(`Overview failed: ${failed.error.code}`);

  const status = registrationStatus(registration.data, todayInIndia());
  const version = published.data?.version;
  const posterCurrent = version !== undefined && tenant.poster_tariff_version === version;
  const checks: [boolean, string, string, string][] = [
    [status === "valid", "Registration", { missing: "Add your registration details", expired: "Your registration has expired", renewal_due: `Renewal is due before ${registration.data?.expires_on}`, valid: `Valid until ${registration.data?.expires_on}` }[status], "registration"],
    [!!registration.data?.certificate_path, "Certificate", registration.data?.certificate_path ? "Uploaded" : "Upload a copy of the certificate", "registration"],
    [version !== undefined, "Rates in three languages", version !== undefined ? `Version ${version} is published` : "Publish your rates", "rates"],
    [(doctors.count ?? 0) > 0, "Doctors", (doctors.count ?? 0) > 0 ? `${doctors.count} listed` : "Add at least one doctor", "doctors"],
    [!!(tenant.name_mr && tenant.name_hi), "Name in Marathi and Hindi", tenant.name_mr && tenant.name_hi ? "Added" : "Add both names", "profile"],
    [!!(tenant.emergency_phone && tenant.grievance_phone), "Emergency and grievance contacts", tenant.emergency_phone && tenant.grievance_phone ? "Added" : "Add both contacts", "profile"],
    [posterCurrent, "Reception poster", posterCurrent ? "Matches the published rates" : "Print a poster for the current rates", "posters"],
    [tenant.published, "Website", tenant.published ? "Live" : "Hidden from the public", ""],
  ];
  const category = penaltyCategory(tenant.facility_subtype, tenant.bed_count);
  const penalty = MAX_PENALTY[category];

  return (
    <>
      <PageTitle title="Overview" />
      <div className="mb-8 flex flex-wrap gap-8">
        <a href={`/t/${slug}/appointments`}><strong className="block text-3xl">{appointments.count ?? 0}</strong>new requests</a>
        <a href={`/t/${slug}/complaints`}><strong className="block text-3xl">{complaints.count ?? 0}</strong>open complaints</a>
      </div>
      <h2 className="mb-3 text-lg font-semibold">Checklist</h2>
      <ul className="divide-y rounded-lg border">
        {checks.map(([ok, title, detail, path]) => (
          <li key={title} className="flex items-center justify-between gap-4 p-4">
            <div><p className="font-medium">{title}</p><p className="text-sm text-muted-foreground">{detail}</p></div>
            {ok ? <span className="text-sm font-semibold text-emerald-800">Done</span>
              : path ? <a className="text-sm font-semibold underline" href={`/t/${slug}/${path}`}>Fix</a> : <span className="text-sm font-semibold text-amber-800">To do</span>}
          </li>
        ))}
      </ul>
      {isManager && (
        <ActionForm className="mt-6" action={setPublished.bind(null, slug, !tenant.published)} submit={tenant.published ? "Hide website" : "Publish website"} variant={tenant.published ? "outline" : "default"} />
      )}
      <p className="mt-8 max-w-2xl text-sm text-muted-foreground">
        Under the Bill&apos;s Schedule you appear to be in category {category}. The maximum penalty is {formatRupees(penalty.display * 100)} for display failures and {formatRupees(penalty.billing * 100)} for billing failures. The Bill applies from dates the Government will notify. This checklist is guidance, not legal advice.
      </p>
    </>
  );
}
