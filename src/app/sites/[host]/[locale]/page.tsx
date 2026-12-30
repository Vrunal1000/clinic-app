import { notFound } from "next/navigation";
import { AppointmentForm } from "@/features/appointments/form";
import { PATIENT_RESPONSIBILITIES, PATIENT_RIGHTS } from "@/features/charter/content";
import { registrationStatus, todayInIndia } from "@/features/compliance/rules";
import { getStorefront } from "@/features/storefront/data";
import { dictionaries, formatDate, localName, SYSTEM_NAMES } from "@/features/storefront/dictionary";
import { RateCard } from "@/features/storefront/rate-card";
import { env } from "@/lib/env";
import { isLocale } from "@/lib/hosts";

const LANGUAGES = { en: "English", mr: "मराठी", hi: "हिन्दी" } as const;

function Section({ id, title, children }: { id: string; title: string; children: React.ReactNode }) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className="scroll-mt-4 border-t py-10">
      <h2 id={`${id}-title`} className="mb-5 text-2xl font-semibold">{title}</h2>
      {children}
    </section>
  );
}

const Phone = ({ value }: { value: string }) => (
  <a className="font-semibold underline underline-offset-4" href={`tel:${value.replace(/[^\d+]/g, "")}`}>{value}</a>
);

export default async function StorefrontPage({ params }: { params: Promise<{ host: string; locale: string }> }) {
  const { host, locale } = await params;
  if (!isLocale(locale)) notFound();
  const site = await getStorefront(decodeURIComponent(host));
  if (!site) notFound();

  const t = dictionaries[locale];
  const { tenant, registration, practitioners, tariff } = site;
  const today = todayInIndia();
  const expired = registrationStatus(registration, today) === "expired";
  const certificateUrl = registration?.certificate_path &&
    `${env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/public/certificates/${registration.certificate_path}`;

  return (
    <>
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:m-2 focus:bg-white focus:p-3 focus:text-black">{t.skip}</a>
      <header className="bg-teal-900 text-white">
        <div className="mx-auto max-w-5xl px-4 py-6">
          <nav aria-label={t.language} className="mb-6 flex justify-end gap-2 text-sm">
            {(["en", "mr", "hi"] as const).map((l) => (
              <a key={l} href={`/${l}`} lang={l} aria-current={l === locale ? "page" : undefined}
                className="rounded px-3 py-2 aria-[current=page]:bg-white aria-[current=page]:text-teal-950">{LANGUAGES[l]}</a>
            ))}
          </nav>
          <h1 className="text-3xl font-semibold sm:text-4xl">{localName(tenant, locale)}</h1>
          <p className="mt-2">{tenant.systems.map((s) => SYSTEM_NAMES[s]?.[locale] ?? s).join(" · ")}</p>
          {registration && (
            <p className="mt-4 inline-block rounded border border-white/50 px-3 py-1.5 text-sm">
              {t.regNo}: <strong>{registration.number}</strong>{expired && ` (${t.expired})`}
            </p>
          )}
          <div className="mt-6 flex flex-wrap gap-3">
            <a href="#book" className="inline-flex min-h-11 items-center rounded-md bg-white px-5 font-semibold text-teal-950">{t.book}</a>
            {tenant.emergency_phone && (
              <a href={`tel:${tenant.emergency_phone.replace(/[^\d+]/g, "")}`} className="inline-flex min-h-11 items-center rounded-md bg-red-700 px-5 font-semibold text-white">
                {t.emergency}: {tenant.emergency_phone}
              </a>
            )}
          </div>
        </div>
      </header>

      <nav aria-label={localName(tenant, locale)} className="border-b">
        <ul className="mx-auto flex max-w-5xl flex-wrap gap-x-6 px-4">
          {(["rates", "doctors", "registration", "rights", "contact"] as const).map((id) => (
            <li key={id}><a href={`#${id}`} className="inline-block py-3 underline-offset-4 hover:underline">{t[id]}</a></li>
          ))}
        </ul>
      </nav>

      <main id="main" className="mx-auto max-w-5xl px-4 pb-16 [&>section:first-child]:border-t-0">
        <Section id="rates" title={t.rates}>
          {tariff ? (
            <>
              <p className="mb-5 max-w-2xl text-muted-foreground">{t.ratesNote}</p>
              <RateCard items={tariff.items} locale={locale} t={t} />
              <p className="mt-4 text-sm text-muted-foreground">{t.version} {tariff.version} · {t.effective} {formatDate(tariff.published_at, locale)}</p>
            </>
          ) : <p>{t.noRates}</p>}
        </Section>

        <Section id="doctors" title={t.doctors}>
          {practitioners.length === 0 ? <p>{t.noDoctors}</p> : (
            <ul className="grid gap-4 sm:grid-cols-2">
              {practitioners.map((p) => (
                <li key={p.id} className="rounded-lg border p-5">
                  <h3 className="text-lg font-semibold">{p.name}</h3>
                  {p.speciality && <p>{p.speciality}</p>}
                  <dl className="mt-3 space-y-1 text-sm">
                    <div><dt className="inline text-muted-foreground">{t.qualification}: </dt><dd className="inline">{p.qualification}</dd></div>
                    <div><dt className="inline text-muted-foreground">{t.council}: </dt><dd className="inline">{p.council}</dd></div>
                    <div><dt className="inline text-muted-foreground">{t.regNo}: </dt><dd className="inline font-semibold">{p.registration_number}</dd></div>
                    {p.schedule.length > 0 && (
                      <div><dt className="text-muted-foreground">{t.schedule}:</dt>
                        {p.schedule.map((s, i) => <dd key={i}>{s.days}: {s.hours}</dd>)}</div>
                    )}
                  </dl>
                </li>
              ))}
            </ul>
          )}
        </Section>

        <Section id="registration" title={t.registration}>
          {registration ? (
            <dl className="grid gap-3 sm:grid-cols-2">
              <div><dt className="text-sm text-muted-foreground">{t.registration}</dt><dd className="font-semibold">{t[registration.kind]}</dd></div>
              <div><dt className="text-sm text-muted-foreground">{t.regNo}</dt><dd className="font-semibold">{registration.number}</dd></div>
              <div><dt className="text-sm text-muted-foreground">{t.issued}</dt><dd>{formatDate(registration.issued_on, locale)}</dd></div>
              <div><dt className="text-sm text-muted-foreground">{t.expires}</dt>
                <dd className={expired ? "font-semibold text-red-700" : ""}>{formatDate(registration.expires_on, locale)}{expired && ` (${t.expired})`}</dd></div>
              {certificateUrl && (
                <div className="sm:col-span-2"><a href={certificateUrl} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center rounded-md border px-4 font-medium">{t.viewCertificate}</a></div>
              )}
            </dl>
          ) : <p>{t.noRegistration}</p>}
        </Section>

        <Section id="rights" title={t.rightsIntro}>
          <ol className="list-decimal space-y-3 pl-6">{PATIENT_RIGHTS.map((r) => <li key={r.en}>{r[locale]}</li>)}</ol>
          <h3 className="mt-8 text-xl font-semibold">{t.responsibilities}</h3>
          <p className="mb-3 text-sm text-muted-foreground">{t.responsibilitiesNote}</p>
          <ul className="list-disc space-y-2 pl-6">{PATIENT_RESPONSIBILITIES.map((r) => <li key={r.en}>{r[locale]}</li>)}</ul>
        </Section>

        <Section id="contact" title={t.contact}>
          <div className="grid gap-6 sm:grid-cols-2">
            <dl className="space-y-3">
              {tenant.address && <div><dt className="text-sm text-muted-foreground">{t.address}</dt><dd className="whitespace-pre-line">{[tenant.address, tenant.district, tenant.pincode].filter(Boolean).join(", ")}</dd></div>}
              {tenant.opening_hours && <div><dt className="text-sm text-muted-foreground">{t.hours}</dt><dd className="whitespace-pre-line">{tenant.opening_hours}</dd></div>}
              {tenant.phone && <div><dt className="text-sm text-muted-foreground">{t.phone}</dt><dd><Phone value={tenant.phone} /></dd></div>}
              {tenant.emergency_phone && <div><dt className="text-sm text-muted-foreground">{t.emergency}</dt><dd><Phone value={tenant.emergency_phone} /></dd></div>}
            </dl>
            <div className="rounded-lg border p-5">
              <h3 className="font-semibold">{t.grievance}</h3>
              {tenant.grievance_name && <p className="mt-2">{tenant.grievance_name}</p>}
              {tenant.grievance_phone && <p><Phone value={tenant.grievance_phone} /></p>}
              {tenant.grievance_email && <p><a className="underline underline-offset-4" href={`mailto:${tenant.grievance_email}`}>{tenant.grievance_email}</a></p>}
              <p className="mt-3 text-sm text-muted-foreground">{t.complaintNote}</p>
            </div>
          </div>
        </Section>

        <Section id="book" title={t.book}>
          <p className="mb-5 max-w-2xl text-muted-foreground">{t.bookIntro}</p>
          <AppointmentForm t={t} minDate={today} />
        </Section>
      </main>
    </>
  );
}
