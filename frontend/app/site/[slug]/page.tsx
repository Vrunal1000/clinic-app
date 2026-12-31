import { ArrowDown, ArrowUp, ArrowUpRight, Clock3, MapPin, Phone, Stethoscope } from "lucide-react";
import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { cache } from "react";
import { ApiError, resolveSite, type Storefront } from "../../../lib/api";
import { copy } from "../../../lib/copy";
import { siteContext } from "../../../lib/middleware";
import { displayDate, isDemo, language, languages, languageUrl, type Language, type Query } from "../../../lib/storefront";
import { Brand, ClinicArt } from "../../brand";
import { AppointmentForm } from "./appointment-form";
import { Rates } from "./rates";

type Props = { params: Promise<{ slug: string }>; searchParams: Promise<Query> };

const readSite = cache(async (slug: string) => {
  const requestHeaders = await headers();
  const ctx = siteContext(requestHeaders, slug);
  if (!ctx) notFound();
  const lang = language(requestHeaders.get("x-clinic-lang"));
  try {
    const site = await resolveSite(ctx.host, slug);
    const name = site.establishment[`name_${lang}`] || site.establishment.name_en;
    return { site, lang, name, basePath: ctx.basePath };
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) notFound();
    // The resolver may go down after the proxy preflight. Return a real 503 on retry.
    redirect("/unavailable");
  }
});

export async function generateMetadata({ params }: Props) {
  const { name } = await readSite((await params).slug);
  return { title: name };
}

function Doctors({ list, lang }: { list: Storefront["practitioners"]; lang: Language }) {
  const t = copy[lang];
  return (
    <section id="doctors" aria-labelledby="doctors-title">
      <h2 id="doctors-title">{t.doctors}</h2>
      {!list.length && <p>{t.doctorsEmpty}</p>}
      {list.map((doctor) => (
        <article key={`${doctor.council_name}-${doctor.council_reg_number}`} className="doctor">
          <div className="doctor-name">
            <span className="doctor-icon"><Stethoscope size={23} aria-hidden="true" /></span>
            <div>
              <h3>{doctor.full_name}</h3>
              <p>{doctor.specialization}</p>
            </div>
          </div>
          <p>{doctor.qualifications}</p>
          <p className="council">{doctor.council_name} · {doctor.council_reg_number}</p>
          {doctor.consultation_timings.length > 0 && (
            <div className="hours">
              <h4><Clock3 size={15} aria-hidden="true" />{t.hours}</h4>
              {doctor.consultation_timings.map(({ days, hours }) => (
                <p key={`${days}-${hours}`}><span>{days}</span> <b>{hours}</b></p>
              ))}
            </div>
          )}
        </article>
      ))}
    </section>
  );
}

function Contact({ site, lang }: { site: Storefront; lang: Language }) {
  const t = copy[lang];
  const clinic = site.establishment;
  const registration = site.compliance.registration_status;
  const certificate = clinic.certificate_file_url;
  const grievance = clinic.grievance_officer_contact;
  return (
    <section id="contact" aria-labelledby="contact-title">
      <h2 id="contact-title">{t.contact}</h2>
      <div className="details">
        <div>
          <h3>{t.details}</h3>
          <p>{[clinic.facility_type, clinic.medicine_system].join(" · ").replaceAll("_", " ")}</p>
          <p>{clinic.address}</p>
          <p>{clinic.municipal_body} · {clinic.district}</p>
          {clinic.phone && <a href={`tel:${clinic.phone}`}>{clinic.phone}</a>}
        </div>
        <div>
          {clinic.emergency_phone && <>
            <h3>{t.emergency}</h3>
            <a href={`tel:${clinic.emergency_phone}`}>{clinic.emergency_phone}</a>
          </>}
          <h3>{t.grievance}</h3>
          <p>{clinic.grievance_officer_name}</p>
          {grievance && <a href={`${grievance.includes("@") ? "mailto" : "tel"}:${grievance}`}>{grievance}</a>}
        </div>
        <div>
          <h3>{t.registration}</h3>
          <p className={registration === "expired" ? "expired" : undefined}>
            {t[registration]} {registration !== "applied" && `· ${t[clinic.registration_status]}`}
          </p>
          {registration !== "applied" && (
            <>
              {clinic.registration_number && <p>{t.number} {clinic.registration_number}</p>}
              {clinic.registration_valid_until && <p>{t.until}: {displayDate(clinic.registration_valid_until, lang)}</p>}
              {certificate && /^https:\/\//i.test(certificate) && (
                <a className="text-link" href={certificate} rel="noreferrer" target="_blank">
                  {t.certificate} <ArrowUpRight size={16} />
                </a>
              )}
            </>
          )}
        </div>
      </div>
    </section>
  );
}

export default async function ClinicPage({ params, searchParams }: Props) {
  const { site, lang, name, basePath } = await readSite((await params).slug);
  const query = await searchParams;
  const t = copy[lang];
  const clinic = site.establishment;
  const demo = isDemo(clinic.registration_number, site.practitioners.map((doctor) => doctor.council_reg_number));
  return (
    <div className="wrap">
      <a className="skip" href="#rates">{t.skip}</a>
      <header className="mast">
        <Brand lang={lang} />
        <nav aria-label={t.navigation}>
          <a href="#rates">{t.rates}</a>
          <a href="#doctors">{t.doctors}</a>
          <a href="#appointments">{t.appointments}</a>
          <a href="#contact">{t.contact}</a>
        </nav>
        <nav className="languages" aria-label={t.language}>
          {(Object.keys(languages) as Language[]).map((key) => (
            <a key={key} lang={key} hrefLang={key} href={languageUrl(query, key, basePath)} aria-current={key === lang ? "page" : undefined}>
              {languages[key]}
            </a>
          ))}
        </nav>
      </header>
      <main>
        <div className="hero">
          <div>
            <p className="eyebrow">{demo ? t.demo : clinic.district}</p>
            <h1>{name}</h1>
            {clinic.address && <p className="address"><MapPin size={18} aria-hidden="true" />{clinic.address}</p>}
            <div className="actions">
              {clinic.phone && <a href={`tel:${clinic.phone}`} className="button light"><Phone size={17} aria-hidden="true" />{t.call}</a>}
              <a href="#rates" className="text-link">{t.rates} <ArrowDown size={17} aria-hidden="true" /></a>
            </div>
          </div>
          <ClinicArt />
        </div>
        <div className="content">
          <section id="rates" aria-labelledby="rates-title">
            <div className="rates-heading">
              <h2 id="rates-title">{t.rates}</h2>
              <p>
                {site.tariff_version != null && <span>{t.version} {site.tariff_version}</span>}
                {site.published_at && <span>{t.updated} {displayDate(site.published_at, lang)}</span>}
              </p>
            </div>
            {!site.compliance.translations_complete && <p>{t.translation}</p>}
            <Rates tariffs={site.tariffs} lang={lang} />
          </section>
          <Doctors list={site.practitioners} lang={lang} />
        </div>
        <AppointmentForm lang={lang} basePath={basePath} whatsapp={clinic.whatsapp} phone={clinic.phone} />
        <Contact site={site} lang={lang} />
      </main>
      <footer><Brand lang={lang} /><a href="#top" className="text-link">{t.back} <ArrowUp size={16} /></a></footer>
    </div>
  );
}
