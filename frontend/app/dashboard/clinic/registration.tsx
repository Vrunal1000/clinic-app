import { useState } from "react";
import type { Controls } from "./editor";
import { useRecord } from "./records";
import { request, type Profile } from "./service";
import s from "./editor.module.css";

type Certificate = { content_type: "application/pdf" | "image/png" | "image/jpeg" | null; needs_reupload: boolean };

export async function loadRegistration() {
  const [saved, certificate] = await Promise.all([request<Profile>("profile"), request<Certificate>("certificate")]);
  return { saved, certificate };
}

export function Registration({ saved, certificate, ...controls }: Controls & { saved: Profile; certificate: Certificate }) {
  const { row, change, save } = useRecord(saved, controls);
  const [file, setFile] = useState<File | null>(null);
  const invalidFile = file && (!file.size || file.size > 10 * 1024 ** 2);
  const applied = row.registration_status === "applied";
  const reupload = saved.legacyCertificate || certificate.needs_reupload;
  const attached = certificate.content_type;
  const issued = !applied && saved.registration_status !== "applied";
  const expired = row.registration_valid_until &&
    row.registration_valid_until < new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Kolkata" }).format(new Date());
  return (
    <div className="grid gap-6">
      <form className="grid gap-4" onSubmit={e => {
        e.preventDefault();
        if (attached && !window.confirm("Saving these details will hide the current certificate until you upload it again. Continue?")) return;
        save("profile", "Registration details saved.");
      }}>
        <div className="grid gap-4 md:grid-cols-2">
          <label>Registration status
            <select value={row.registration_status} onChange={e => {
              const status = e.target.value as Profile["registration_status"];
              change({ ...row, registration_status: status,
                ...(status === "applied" && { registration_issued_on: null, registration_valid_until: null }) });
            }}>
              <option value="applied" disabled={saved.legacyCertificate}>Applied</option>
              <option value="provisional">Provisional</option>
              <option value="permanent">Permanent</option>
            </select>
          </label>
          <label>{applied ? "Application reference (optional)" : "Registration number *"}
            <input value={row.registration_number ?? ""} maxLength={200} required={!applied}
              onChange={e => change({ ...row, registration_number: e.target.value || null })} />
          </label>
          {!applied && <>
            <label>Issued on
              <input type="date" value={row.registration_issued_on ?? ""} max={row.registration_valid_until ?? undefined}
                onChange={e => change({ ...row, registration_issued_on: e.target.value || null })} />
            </label>
            <label>Valid until *
              <input type="date" required value={row.registration_valid_until ?? ""} min={row.registration_issued_on ?? undefined}
                onChange={e => change({ ...row, registration_valid_until: e.target.value || null })} />
            </label>
          </>}
        </div>
        <p className={s.note}>Preview: {applied ? "Application submitted" : expired ? "Expired" : row.registration_status}
          {row.registration_number && ` · ${row.registration_number}`}
          {row.registration_issued_on && ` · Issued ${row.registration_issued_on}`}
          {row.registration_valid_until && ` · Valid until ${row.registration_valid_until}`}</p>
        {attached && <p>Changing registration details will require a new certificate upload.</p>}
        <div><button type="submit" disabled={!controls.dirty}>Save registration</button></div>
      </form>
      <form className={`${s.group} grid gap-4`} onSubmit={e => {
        e.preventDefault();
        if (!file || invalidFile || controls.dirty || !issued) return;
        if (attached && !window.confirm("Replace the current public certificate?")) return;
        const form = new FormData();
        form.set("file", file);
        controls.run(async () => {
          await request("certificate", "PUT", form);
          return "Registration certificate uploaded.";
        });
      }}>
        <h3>Registration certificate</h3>
        {reupload ? <p className={s.warning}>
          {saved.legacyCertificate ? "Old external links are not displayed. Remove the old link before switching to Applied."
            : "The registration has changed. The previous file is hidden."} Re-upload the current certificate.
        </p> : <p>{attached ? `Current certificate: ${attached.split("/")[1].toUpperCase()}` : "No certificate uploaded."}</p>}
        {(controls.dirty || !issued) && <p>Save the issued registration before uploading its certificate.</p>}
        {saved.registration_status !== "applied" && (
          <fieldset className="grid gap-3" disabled={controls.dirty || !issued}>
            <label>Upload a PNG, JPEG or static PDF (up to 10 pages, 10 MiB)
              <input type="file" name="file" accept="application/pdf,image/png,image/jpeg" required
                onChange={e => setFile(e.target.files?.[0] ?? null)} />
            </label>
            {invalidFile && <p role="alert">Choose a nonempty file no larger than 10 MiB.</p>}
            <p>Patients will be able to view this file. Check it contains no patient details.</p>
          </fieldset>
        )}
        <div className="flex flex-wrap gap-3">
          {issued && !controls.dirty && <button type="submit" disabled={!file || !!invalidFile}>
            {attached ? "Replace certificate" : "Upload certificate"}
          </button>}
          {(attached || reupload) && <button type="button" className={s.danger} disabled={controls.dirty}
            onClick={() => {
              if (window.confirm("Remove the certificate and any old link? This cannot be undone.")) {
                controls.run(async () => {
                  await request("certificate", "DELETE");
                  return "Certificate removed.";
                });
              }
            }}>Remove certificate</button>}
        </div>
      </form>
    </div>
  );
}
