import QRCode from "qrcode";
import type { Bill, BillLine, Estimate, EstimateLine } from "@/features/billing/data";
import { sum } from "@/features/billing/data";
import { PATIENT_RIGHTS } from "@/features/charter/content";
import type { Storefront } from "@/features/storefront/data";
import { dictionaries, formatDate } from "@/features/storefront/dictionary";
import { unitName } from "@/features/tariff/units";
import type { Tenant } from "@/features/tenancy/session";
import { formatRupees } from "@/lib/money";

type Head = { tenant: Tenant; registrationNumber?: string };

const Letterhead = ({ tenant, registrationNumber }: Head) => (
  <header className="letterhead">
    <h1>{tenant.name_en}</h1>
    <p>{[tenant.address, tenant.district, tenant.pincode].filter(Boolean).join(", ")}</p>
    <p>{[tenant.phone && `Phone: ${tenant.phone}`, registrationNumber && `Registration: ${registrationNumber}`].filter(Boolean).join(" | ")}</p>
  </header>
);

export function BillDocument({ bill, lines, version, ...head }: Head & { bill: Bill; lines: BillLine[]; version: number }) {
  return (
    <article>
      <Letterhead {...head} />
      {bill.status !== "finalized" && <p className="stamp">{bill.status === "cancelled" ? "CANCELLED" : "DRAFT, NOT A BILL"}</p>}
      <h2>Itemised bill {bill.number ?? ""}</h2>
      <p>Date: {formatDate(bill.finalized_at ?? bill.created_at, "en")}</p>
      <p>Patient: {bill.patient_name}{bill.patient_phone && `, ${bill.patient_phone}`}</p>
      {bill.practitioner_name && <p>Doctor: {bill.practitioner_name}</p>}
      <table>
        <thead><tr><th>Item</th><th className="n">Qty</th><th className="n">Rate</th><th className="n">Amount</th></tr></thead>
        <tbody>{lines.map((l) => (
          <tr key={l.id}><td>{l.description}{l.kind === "additional" && <small>Additional charge, consented estimate</small>}{l.kind === "emergency" && <small>Emergency: {l.emergency_reason}</small>}</td>
            <td className="n">{l.quantity}</td><td className="n">{formatRupees(l.unit_price_paise)}</td><td className="n">{formatRupees(l.amount_paise)}</td></tr>
        ))}</tbody>
      </table>
      <div className="totals"><p>Subtotal: {formatRupees(sum(lines))}</p>{bill.discount_paise > 0 && <p>Discount: {formatRupees(bill.discount_paise)}</p>}<p><strong>Total: {formatRupees(sum(lines) - bill.discount_paise)}</strong></p></div>
      <footer>Listed services are charged at or below displayed rates, version {version}.</footer>
    </article>
  );
}

export function EstimateDocument({ estimate: e, lines, ...head }: Head & { estimate: Estimate; lines: EstimateLine[] }) {
  return (
    <article>
      <Letterhead {...head} />
      <h2>Written estimate {e.number ?? "(draft)"}</h2>
      <p>Date: {formatDate(e.issued_at ?? e.created_at, "en")}</p><p>Patient: {e.patient_name}</p><p>Reason: {e.reason}</p>
      <table>
        <thead><tr><th>Item</th><th className="n">Qty</th><th className="n">Rate</th><th className="n">Amount</th></tr></thead>
        <tbody>{lines.map((l) => <tr key={l.id}><td>{l.description}</td><td className="n">{l.quantity}</td><td className="n">{formatRupees(l.unit_price_paise)}</td><td className="n">{formatRupees(l.quantity * l.unit_price_paise)}</td></tr>)}</tbody>
      </table>
      <div className="totals"><p><strong>Estimated total: {formatRupees(sum(lines))}</strong></p></div>
      <section className="consent">
        <p>I have been told why these additional charges are needed and their estimated cost. I agree / do not agree.</p>
        <p lang="mr">हे अतिरिक्त शुल्क का आवश्यक आहे आणि त्याचा अंदाजे खर्च मला सांगण्यात आला आहे. मी सहमत आहे / नाही.</p>
        <p lang="hi">मुझे बताया गया है कि यह अतिरिक्त शुल्क क्यों आवश्यक है और इसका अनुमानित खर्च कितना है। मैं सहमत हूँ / नहीं हूँ।</p>
        <p className="sign">Name and relationship: ____________________ Signature: ____________________ Date: __________</p>
      </section>
    </article>
  );
}

const PosterHead = ({ tenant, registrationNumber }: Head) => (
  <header className="letterhead"><h1>{tenant.name_en}</h1><p className="names"><span lang="mr">{tenant.name_mr}</span> <span lang="hi">{tenant.name_hi}</span></p>
    {registrationNumber && <p>Registration number / नोंदणी क्रमांक / पंजीकरण संख्या: <strong>{registrationNumber}</strong></p>}</header>
);

export async function RatesPoster({ tariff, url, ...head }: Head & { tariff: NonNullable<Storefront["tariff"]>; url: string }) {
  const qr = await QRCode.toDataURL(url, { margin: 1, width: 480, errorCorrectionLevel: "M" });
  return (
    <article>
      <PosterHead {...head} />
      <h2>Rates / दर / दरें</h2>
      <table>
        <thead><tr><th>English</th><th>मराठी</th><th>हिन्दी</th><th className="n">₹</th></tr></thead>
        <tbody>{tariff.items.map((i) => (
          <tr key={i.id}><td>{i.name_en}<small>{i.unit}</small></td><td lang="mr">{i.name_mr}<small>{unitName(i.unit, "mr")}</small></td><td lang="hi">{i.name_hi}<small>{unitName(i.unit, "hi")}</small></td><td className="n"><strong>{formatRupees(i.price_paise)}</strong></td></tr>
        ))}</tbody>
      </table>
      <section className="qr">
        {/* eslint-disable-next-line @next/next/no-img-element -- inline data URL for print */}
        <img src={qr} alt={`QR code for ${url}`} />
        <div><p><strong>{url.replace(/^https?:\/\//, "")}</strong></p>
          <p>Scan for current rates. / <span lang="mr">सध्याचे दर पाहण्यासाठी स्कॅन करा.</span> / <span lang="hi">वर्तमान दरें देखने के लिए स्कैन करें।</span></p>
          <p>Version {tariff.version}, {formatDate(tariff.published_at, "en")}</p></div>
      </section>
    </article>
  );
}

export function RightsPoster(head: Head) {
  return (
    <article>
      <PosterHead {...head} />
      <div className="columns">{(["mr", "hi", "en"] as const).map((l) => <section key={l} lang={l}><h2>{dictionaries[l].rights}</h2><ol>{PATIENT_RIGHTS.map((r) => <li key={r.en}>{r[l]}</li>)}</ol></section>)}</div>
    </article>
  );
}

export function DoctorsPoster({ doctors, ...head }: Head & { doctors: Storefront["practitioners"] }) {
  return (
    <article>
      <PosterHead {...head} />
      <h2>Doctors / डॉक्टर</h2>
      <table><thead><tr><th>Name / नाव / नाम</th><th>Qualification / पात्रता / योग्यता</th><th>Registration number / नोंदणी क्रमांक / पंजीकरण संख्या</th></tr></thead>
        <tbody>{doctors.map((d) => <tr key={d.id}><td>{d.name}<small>{d.speciality}</small></td><td>{d.qualification}</td><td><strong>{d.registration_number}</strong><small>{d.council}</small></td></tr>)}</tbody></table>
    </article>
  );
}
