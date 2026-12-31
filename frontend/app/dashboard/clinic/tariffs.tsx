import Link from "next/link";
import type { Controls } from "./editor";
import { TranslationFields } from "./fields";
import { Records, useRecord } from "./records";
import { request, type Rate, type Review } from "./service";
import { locales } from "./translations";
import s from "./editor.module.css";

const fields = { name: "Service name", description: "Description" };
const blank: Rate = {
  id: "", version_id: "", code: "", category: "consultation", standard_rate_inr: "", is_active: true,
  name_en: "", name_mr: "", name_hi: "", description_en: "", description_mr: "", description_hi: "",
};

function RateForm({ saved, ...controls }: Controls & { saved: Rate }) {
  const { row, change, save } = useRecord(saved, controls);
  return (
    <form className="grid gap-5" onSubmit={e => {
      e.preventDefault();
      save("rates", "Saved to draft. Published rates are unchanged.");
    }}>
      <div className="grid gap-3 md:grid-cols-3">
        <label>Service code *
          <input required maxLength={40} value={row.code} onChange={e => change({ ...row, code: e.target.value })} />
        </label>
        <label>Category
          <select value={row.category} onChange={e => change({ ...row, category: e.target.value as Rate["category"] })}>
            <option value="consultation">Consultation</option>
            <option value="procedure">Procedure</option>
            <option value="investigation">Investigation</option>
            <option value="room">Room</option>
            <option value="package">Package</option>
          </select>
        </label>
        <label>Standard charge (₹) *
          <input inputMode="decimal" required value={row.standard_rate_inr} pattern="[0-9]+(\.[0-9]{1,2})?"
            title="Use rupees with up to two decimal places, for example 250.50."
            onChange={e => change({ ...row, standard_rate_inr: e.target.value })} />
        </label>
      </div>
      <label><input type="checkbox" checked={row.is_active}
        onChange={e => change({ ...row, is_active: e.target.checked })} />Include in published rates</label>
      <p>Active services need names in all three languages before publication.</p>
      <TranslationFields row={row} change={change} fields={fields}>
        <p>{row.code} · {row.category} · ₹{row.standard_rate_inr}{!row.is_active && " · Hidden"}</p>
      </TranslationFields>
      <div><button type="submit" disabled={!controls.dirty}>Save to draft</button></div>
    </form>
  );
}

function RatePreview({ title, rate }: { title: string; rate: Review["changes"][number]["after"] }) {
  return (
    <div className="grid content-start gap-2">
      <strong>{title}</strong>
      {!rate ? <p>Not listed</p> : <>
        <p>{rate.category} · ₹{rate.standard_rate_inr}</p>
        {locales.map(lang => (
          <div lang={lang} key={lang}>
            <p>{rate[`name_${lang}`] || "—"}</p>
            <p>{rate[`description_${lang}`]}</p>
          </div>
        ))}
      </>}
    </div>
  );
}

export function Tariffs({ items, review, ...controls }: Controls & { items: Rate[]; review: Review }) {
  const { version, revision, draft_id, changes, live_version, website_live } = review;
  const active = items.filter(item => item.is_active);
  const incomplete = active.filter(item => locales.some(lang => !item[`name_${lang}`].trim()));
  return (
    <div className="grid gap-5">
      <p>Published: {live_version ?? "none"} · Draft {version} · Revision {revision} · Website {website_live ? "live" : "hidden"}</p>
      <Records items={items} blank={blank} fields={fields} title="service" controls={controls}
        label={row => [row.code, row.name_en, row.name_mr, row.name_hi].filter(Boolean).join(" · ")}>
        {saved => <RateForm saved={saved} {...controls} />}
      </Records>
      {!active.length ? <p className={s.warning}>Include at least one service before publishing.</p>
        : incomplete.length > 0 && <p className={s.warning}>
          Missing service names: {incomplete.map(item => item.code).join(", ")}. Complete all three names to publish.
        </p>}
      {!changes.length ? <p>No unpublished changes.</p> : (
        <details>
          <summary>Review whole draft · {changes.length} {changes.length === 1 ? "change" : "changes"}</summary>
          <div className="grid gap-4 py-4">
            {changes.map(({ code, before, after }) => (
              <article key={code} className={`${s.group} grid gap-2`}>
                <h3>{code}</h3>
                <div className="grid gap-4 sm:grid-cols-2">
                  <RatePreview title="Published" rate={before} />
                  <RatePreview title="Draft" rate={after} />
                </div>
              </article>
            ))}
            <p>Publishing includes all saved edits and imports. You cannot edit a published version.
              {website_live ? " Website rates will change immediately." : " The website will stay hidden."}</p>
            {controls.dirty && <p>Save or discard your changes before publishing.</p>}
            <div>
              <button type="button" disabled={controls.dirty || !active.length || !!incomplete.length}
                onClick={() => {
                  if (!window.confirm(`Publish the entire reviewed draft as version ${version}?`)) return;
                  controls.run(async () => {
                    const result = await request<{ version: number }>("publish", "POST", { draft_id, revision });
                    return `Version ${result.version} published. Replace the printed poster when ready.`;
                  });
                }}>Publish version {version}</button>
            </div>
          </div>
        </details>
      )}
      <div><Link className="text-link" href="/dashboard/tariffs">Manage imports and printed posters →</Link></div>
    </div>
  );
}
