import { env } from "@/lib/env";
import { originFor } from "@/lib/hosts";

const FEATURES = [
  ["A website in three languages", "Rates, doctors, registration and patient rights in English, Marathi and Hindi."],
  ["Bills that match your rate card", "Staff cannot bill a listed service above its published rate."],
  ["Estimates and consent", "Keep a written estimate and consent record for additional charges."],
  ["Reception posters", "Print A3 and A4 rate posters with a QR code to your live rates."],
  ["Appointment requests", "Patients send a request, then continue on WhatsApp."],
  ["Renewal reminders", "See registration expiry and missing details in one place."],
];

export default function MarketingPage() {
  const app = originFor("app", env.NEXT_PUBLIC_ROOT_DOMAIN);
  return (
    <main>
      <div className="bg-teal-900 text-white">
        <div className="mx-auto max-w-5xl px-4 py-16 sm:py-24">
          <h1 className="max-w-3xl text-4xl font-semibold sm:text-5xl">One rate card for your website, reception and bills</h1>
          <p className="mt-5 max-w-2xl text-lg">For clinics, diagnostic centres and hospitals in Maharashtra preparing for the Clinical Establishments (Registration and Regulation) Bill, 2026.</p>
          <div className="mt-8 flex flex-wrap gap-3">
            <a href={`${app}/signup`} className="inline-flex min-h-11 items-center rounded-md bg-white px-5 font-semibold text-teal-950">Start a 30-day trial</a>
            <a href={`${app}/login`} className="inline-flex min-h-11 items-center rounded-md border border-white px-5 font-semibold">Sign in</a>
          </div>
        </div>
      </div>
      <ul className="mx-auto grid max-w-5xl gap-x-10 gap-y-8 px-4 py-14 sm:grid-cols-2">
        {FEATURES.map(([title, text]) => <li key={title}><h2 className="text-xl font-semibold">{title}</h2><p className="mt-1 text-muted-foreground">{text}</p></li>)}
      </ul>
      <p className="mx-auto max-w-5xl border-t px-4 py-8 text-sm text-muted-foreground">
        Both Houses passed the Bill in December 2026. It takes effect on dates the Government will notify. This service helps you prepare; it is not legal advice or a government certification.
      </p>
    </main>
  );
}
