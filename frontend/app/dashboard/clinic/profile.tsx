import type { Controls } from "./editor";
import { TranslationFields } from "./fields";
import { Records, useRecord } from "./records";
import type { Doctor, Profile } from "./service";

const clinicFields = {
  name: "Clinic name", facility_type: "Facility type", medicine_system: "System of medicine",
  address: "Address", district: "District", municipal_body: "Municipal body",
  opening_hours: "Opening hours", grievance_officer_name: "Grievance officer",
  grievance_instructions: "How to submit a grievance",
};
const contacts = {
  phone: "Clinic phone", emergency_phone: "Emergency phone",
  whatsapp: "WhatsApp (include country code)", grievance_officer_contact: "Grievance officer contact",
};
const contactKeys = Object.keys(contacts) as (keyof typeof contacts)[];

export function ProfileForm({ saved, ...controls }: Controls & { saved: Profile }) {
  const { row, change, save } = useRecord(saved, controls);
  return (
    <form className="grid gap-5" onSubmit={e => { e.preventDefault(); save("profile", "Clinic profile saved."); }}>
      <div className="grid gap-3 md:grid-cols-2">
        {contactKeys.map(key => (
          <label key={key}>{contacts[key]}
            <input type={key === "grievance_officer_contact" ? "text" : "tel"}
              maxLength={key === "grievance_officer_contact" ? 1000 : 30}
              pattern={key === "whatsapp" ? "\\+?[1-9](?:[ \\-]?[0-9]){9,14}" : undefined}
              value={row[key]} onChange={e => change({ ...row, [key]: e.target.value })} />
          </label>
        ))}
      </div>
      <TranslationFields row={row} change={change} fields={clinicFields}>
        {contactKeys.map(key => row[key] && <p key={key}>{contacts[key]}: {row[key]}</p>)}
      </TranslationFields>
      <div><button type="submit" disabled={!controls.dirty}>Save profile</button></div>
    </form>
  );
}

const doctorFields = {
  full_name: "Full name", qualifications: "Qualifications", specialization: "Specialization",
  council_name: "Council name", consultation_timings: "Consultation times",
};
const blank: Doctor = {
  id: "", full_name: "", qualifications: "", specialization: "", council_name: "", council_reg_number: "",
  consultation_timings: [], display_order: 0, is_active: true, translations: {},
};

function DoctorForm({ saved, ...controls }: Controls & { saved: Doctor }) {
  const { row, change, save } = useRecord(saved, controls);
  return (
    <form className="grid gap-5" onSubmit={e => { e.preventDefault(); save("practitioners", "Practitioner saved."); }}>
      <div className="grid gap-3 md:grid-cols-2">
        <label>Council registration number *
          <input required maxLength={200} value={row.council_reg_number}
            onChange={e => change({ ...row, council_reg_number: e.target.value })} />
        </label>
        <label>Display order (lowest first)
          <input required type="number" min="0" max="10000" value={row.display_order}
            onChange={e => change({ ...row, display_order: Number(e.target.value) })} />
        </label>
      </div>
      <label><input type="checkbox" checked={row.is_active}
        onChange={e => change({ ...row, is_active: e.target.checked })} />Show on website</label>
      <TranslationFields row={row} change={change} fields={doctorFields}>
        <p>Council registration: {row.council_reg_number}</p>
        {!row.is_active && <p>Hidden from patients</p>}
      </TranslationFields>
      <div><button type="submit" disabled={!controls.dirty}>Save practitioner</button></div>
    </form>
  );
}

export function Practitioners({ items, ...controls }: Controls & { items: Doctor[] }) {
  return (
    <Records items={items} blank={blank} title="practitioner" fields={doctorFields} controls={controls}
      label={row => `${row.full_name} · ${row.council_reg_number}`}>
      {saved => <DoctorForm saved={saved} {...controls} />}
    </Records>
  );
}
