import { useEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, Plus } from "lucide-react";
import {
  base, canApply, categories, editFields, fields, matches, pageSize, sameDraft,
  type Edit, type Field, type Filter, type Job, type Overview, type Row,
} from "./review";
import s from "./tariffs.module.css";

const keys = Object.keys(fields) as Field[];
const filters: Record<Filter, string> = {
  all: "All", attention: "Needs approval", add: "Additions", update: "Updates",
  unchanged: "Unchanged", excluded: "Excluded",
};
type Save = (edit: Edit) => Promise<boolean>;

export function Mapping({ headers, save }: { headers: string[]; save: Save }) {
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const selected = Object.values(mapping).filter(Boolean);
  const duplicate = selected.length !== new Set(selected).size;
  const hasName = !!(mapping.name_en || mapping.name_mr || mapping.name_hi);
  return (
    <form className={s.stack} onSubmit={(event) => {
      event.preventDefault();
      void save({
        action: "map", mapping: Object.fromEntries(Object.entries(mapping).filter(([, value]) => value)),
      });
    }}>
      <h3>Match your spreadsheet columns</h3>
      <p>Choose at least one name and the standard rate, not a discount, minimum or maximum. Leave absent columns blank.</p>
      <div className={s.fields}>
        {keys.map((key) => (
          <label key={key}>{fields[key]}
            <select value={mapping[key] ?? ""} required={key === "price_text"}
              onChange={(event) => setMapping({ ...mapping, [key]: event.target.value })}>
              <option value="">Choose a column</option>
              {headers.map((header, index) => <option key={index} value={header}>{header}</option>)}
            </select>
          </label>
        ))}
      </div>
      {duplicate && <p role="alert" className={s.warning}>Use each column only once.</p>}
      <div><button className="button" disabled={!hasName || !mapping.price_text || duplicate}>Use these columns</button></div>
    </form>
  );
}

function Source({ row, number, jobId }: { row: Row; number: number; jobId: string }) {
  return (
    <div className={s.source}>
      <strong>Row {number}{row.source_page != null && ` · Page ${row.source_page}`}</strong>
      {row.source_page && (
        <a className="text-link" href={`${base}/${jobId}/source?page=${row.source_page}`}
          target="_blank" rel="noopener noreferrer">View original page {row.source_page} in a new tab</a>
      )}
      <p dir="auto">{row.source_text || "No source text. Check the original."}</p>
      {row.transliteration_mr && <p>Marathi pronunciation: <span lang="mr">{row.transliteration_mr}</span></p>}
      {row.transliteration_hi && <p>Hindi pronunciation: <span lang="hi">{row.transliteration_hi}</span></p>}
      {row.flags.length > 0 && (
        <p className={s.flag}>{row.flags.map((flag) => flag.replaceAll("_", " ")).join(" · ")}</p>
      )}
    </div>
  );
}

function Editor({ row, close, save }: { row?: Row; close: () => void; save: Save }) {
  const [values, setValues] = useState(() => editFields(row));
  const first = useRef<HTMLInputElement>(null);
  useEffect(() => { first.current?.focus(); }, []);
  const update = row?.action === "update";
  // A changed code can turn an addition into a replacement. Ask the server to
  // classify it before enabling confirmation, including restored exclusions.
  const recheck = !row?.selected || row.code !== values.code
    || (row.action === "unchanged" && keys.some((key) => values[key] !== row[key]));
  return (
    <form className={s.stack} onSubmit={async (event) => {
      event.preventDefault();
      const approved = (event.nativeEvent as SubmitEvent).submitter?.getAttribute("value") === "approve";
      if (await save({ action: row ? "save" : "add", row: { ...values, selected: true, approved } })) close();
    }}>
      <h3>{row ? "Check against the original" : "Add a missed service"}</h3>
      <div className={s.fields}>
        {keys.map((key) => {
          const lang = key.startsWith("name_") ? key.slice(5) : undefined;
          const suggested = lang && (row?.translated.includes(lang) || row?.translated.includes(key));
          return (
            <label key={key}>
              {fields[key]} {suggested && <small>· translated</small>}
              {key === "category" ? (
                <select required value={values.category ?? ""}
                  onChange={(event) => setValues({ ...values, category: event.target.value })}>
                  <option value="">Select category</option>
                  {categories.map((name) => <option key={name} value={name}>{name}</option>)}
                </select>
              ) : (
                <input lang={lang} value={values[key]} required inputMode={key === "price_text" ? "decimal" : "text"}
                  ref={key === "code" ? first : undefined} maxLength={key === "code" ? 40 : 200}
                  onChange={(event) => setValues({ ...values, [key]: event.target.value })} />
              )}
            </label>
          );
        })}
      </div>
      <p className={s.hint}>
        Confirm the code, all three names and the exact price, including any zero rate.
        {recheck ? " Save for review first to check the code against existing services."
          : update && " Approval confirms this code matches an existing service and will replace its rate."}
        {row && !row.selected && " Saving includes this service again."}
      </p>
      <div className={s.actions}>
        <button className={s.secondary} value="save" formNoValidate={!!row}>Save for review</button>
        <button className="button" value="approve" disabled={recheck}>{update ? "Confirm update and approve" : "Save and approve"}</button>
        <button type="button" className="text-link" onClick={close}>Discard edits</button>
      </div>
    </form>
  );
}

type Props = {
  job: Job; draft: Overview; offset: number; save: Save; apply: () => void; navigate: (offset: number) => void;
};

export function ReviewGrid({ job, draft, offset, save, apply, navigate }: Props) {
  const [filter, setFilter] = useState<Filter>("all");
  const [editing, setEditing] = useState<string | null>(null);
  const { counts, rows } = job;
  const visible = rows.filter((row) => matches(row, filter));
  const locked = editing !== null;
  const stale = !sameDraft(job, draft);
  const totals = {
    Extracted: counts.total, Selected: counts.selected, Unresolved: counts.unresolved,
    Excluded: counts.excluded, Additions: counts.added, Updates: counts.updated, Unchanged: counts.unchanged,
  };
  return (
    <div className={s.stack}>
      <dl className={s.metrics} aria-label="All pages">
        {Object.entries(totals).map(([label, count]) => (
          <div key={label}><dt>{label}</dt><dd>{count}</dd></div>
        ))}
      </dl>
      {stale && (
        <div className={s.warning}>
          <p>The draft changed. Compare the latest draft below. Refreshing matches clears previous approvals so you can review the new rates.</p>
          <button className="text-link" disabled={locked} onClick={() => save({ action: "refresh" })}>Refresh matches</button>
        </div>
      )}
      <p>Review flagged prices and existing codes individually. Bulk approval covers only eligible translations across all pages ({counts.eligible}).</p>
      <div className={s.actions}>
        <button className={s.secondary} disabled={locked || stale || !counts.eligible} onClick={() => save({ action: "approve" })}>
          Approve all eligible translations
        </button>
        <button className="text-link" disabled={locked || stale || counts.total >= 1000} onClick={() => setEditing("new")}>
          <Plus size={18} aria-hidden /> Add missed row
        </button>
      </div>
      {editing === "new" && <Editor save={save} close={() => setEditing(null)} />}
      <div className={s.between}>
        <label>Filter this page
          <select disabled={locked} value={filter} onChange={(event) => setFilter(event.target.value as Filter)}>
            {Object.entries(filters).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
        <div className={s.actions}>
          <button className="text-link" disabled={locked || !offset} onClick={() => navigate(offset - pageSize)}>
            <ArrowLeft size={16} aria-hidden /> Previous
          </button>
          <span>Page {offset / pageSize + 1} of {Math.max(1, Math.ceil(counts.total / pageSize))}</span>
          <button className="text-link" disabled={locked || offset + pageSize >= counts.total} onClick={() => navigate(offset + pageSize)}>
            Next <ArrowRight size={16} aria-hidden />
          </button>
        </div>
      </div>
      {!visible.length && <p className={s.hint}>No matching rows on this page. Try another filter or page.</p>}
      {visible.map((row) => {
        const number = offset + rows.indexOf(row) + 1;
        const label = row.code || `row ${number}`;
        return (
          <article key={row.id} className={s.row} aria-label={`Row ${number}: ${label}`}>
            <Source row={row} number={number} jobId={job.job_id} />
            {editing === row.id ? (
              <Editor key={job.review_revision} row={row} save={save} close={() => setEditing(null)} />
            ) : (
              <div>
                <div className={s.between}>
                  <strong>{label} · {row.category || "Category needed"}</strong>
                  <strong>{row.price_text ? `₹${row.price_text}` : "Price needed"}</strong>
                </div>
                <p lang="en">{row.name_en || "English name needed"}</p>
                <p lang="mr">{row.name_mr || "—"}</p>
                <p lang="hi">{row.name_hi || "—"}</p>
                {row.translated.length > 0 && <p className={s.hint}>Suggested: {row.translated.join(", ")}</p>}
                <div className={s.between}>
                  <span className={s.badge}>
                    {row.selected ? `${row.action} · ${row.approved ? "approved" : "needs approval"}` : "Excluded"}
                  </span>
                  <div className={s.actions}>
                    <button className="text-link" disabled={locked || stale} onClick={() => setEditing(row.id)}>
                      {row.selected ? "Review" : "Restore"} {label}
                    </button>
                    {row.selected && <button className={s.danger} disabled={locked || stale}
                      onClick={() => save({ action: "save", row: { ...editFields(row), selected: false } })}>
                      Exclude <span className="sr-only">{label}</span>
                    </button>}
                  </div>
                </div>
              </div>
            )}
          </article>
        );
      })}
      <div className={s.between}>
        <p className={s.hint}>
          {locked ? "Save or discard your edits first." : counts.unresolved
            ? "Resolve or exclude every outstanding row first." : "Omitted services stay in the draft. Nothing is published yet."}
        </p>
        <button className="button" disabled={locked || !canApply(job, draft)} onClick={apply}>Apply selected to draft</button>
      </div>
    </div>
  );
}
