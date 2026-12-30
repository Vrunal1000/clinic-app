import { Download, FileUp, History } from "lucide-react";
import { useState } from "react";
import { fields, uploadProblem, type Overview } from "./review";
import s from "./tariffs.module.css";

const template = `\uFEFF${Object.keys(fields).join(",")}\r\n`;

export function Imports({ jobs, resume, start }: {
  jobs: Overview["jobs"]; resume: (id: string) => void; start: (file: File, key: string) => void;
}) {
  const [selection, setSelection] = useState<{ file: File; key: string } | null>(null);
  const issue = selection && uploadProblem(selection.file);
  const available = jobs.filter(({ status }) => !["applied", "cancelled"].includes(status));
  return (
    <section className={`${s.panel} ${s.columns}`} aria-label="Imports">
      <form className={s.stack} onSubmit={(event) => {
        event.preventDefault();
        if (selection && !issue) start(selection.file, selection.key);
      }}>
        <h2>Import a rate card</h2>
        <p>Start with a price list or use the template. A trilingual spreadsheet works without AI.</p>
        <div className={s.upload}>
          <label htmlFor="file">Rate card file</label>
          <input id="file" type="file" accept=".csv,.xls,.xlsx,.pdf,.jpg,.jpeg,.png" required
            aria-describedby="limits privacy" onChange={(event) => {
              const file = event.target.files?.[0];
              setSelection(file ? { file, key: crypto.randomUUID() } : null);
            }} />
          <p id="limits" className={s.hint}>CSV, Excel (.xls or .xlsx), PDF, JPEG or PNG. Up to 10 MB, 10 PDF pages and 1,000 rows.</p>
        </div>
        <p id="privacy" className={s.flag}>Do not upload patient records or personal health details.</p>
        {issue && <p role="alert" className={s.warning}>{issue}</p>}
        <div className={s.actions}>
          <button className="button" disabled={!selection || !!issue}><FileUp size={18} aria-hidden /> Upload for review</button>
          <a href={`data:text/csv;charset=utf-8,${encodeURIComponent(template)}`} download="tariff-template.csv" className="text-link">
            <Download size={18} aria-hidden /> CSV template
          </a>
        </div>
      </form>
      <div className={s.stack}>
        <h3><History size={19} aria-hidden /> Saved imports</h3>
        <p className={s.hint}>Return to a saved review within seven days. Applying rates to a draft does not publish them.</p>
        {available.length === 0 ? <p>No imports to resume.</p> : (
          <div>
            {available.map(({ job_id, status }) => (
              <div key={job_id} className={s.history}>
                <button className="text-link" onClick={() => resume(job_id)}>Resume import · {job_id.slice(0, 8)}</button>
                <span className={s.badge}>{status}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}

export function Warnings({ warnings, owner }: { warnings: string[]; owner: boolean }) {
  if (!warnings.length) return null;
  return (
    <aside className={s.warning} aria-label="Checks before publishing">
      <h3>Items to check</h3>
      <ul>{warnings.map((warning) => <li key={warning}>{warning.replaceAll("_", " ")}</li>)}</ul>
      <p>“Not printed” means absent from the document. “Missing on file” means the clinic record needs attention.</p>
      <p>{owner ? "Verify clinic and practitioner details against official records and update missing information."
        : "Ask the clinic owner to verify missing details and update clinic or practitioner records."}
        {" "}Profile reminders don’t block publication.</p>
    </aside>
  );
}
