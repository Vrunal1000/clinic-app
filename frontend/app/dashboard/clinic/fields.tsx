import { useState, type ReactNode } from "react";
import {
  languages, locales, localized, missing, translation, updateTranslation,
  type Language, type Slot, type Translations,
} from "./translations";
import s from "./editor.module.css";

type Row = Record<string, unknown> & { translations?: Translations };
type Labels = Record<string, string>;
const required = ["name", "facility_type", "medicine_system", "full_name", "qualifications", "council_name"];
const multiline = ["address", "opening_hours", "grievance_instructions", "description"];

function Schedule({ slots, language, change }: {
  slots: Slot[]; language: Language; change: (slots: Slot[]) => void;
}) {
  return (
    <div className="grid content-start gap-3">
      <strong>{languages[language]}</strong>
      {slots.map((slot, index) => (
        <div className="grid gap-2" key={index}>
          {(["days", "hours"] as const).map(key => (
            <label key={key}>{key === "days" ? "Days" : "Hours"} · {languages[language]} {index + 1}
              <input lang={language} required maxLength={200} value={slot[key]}
                onChange={e => change(slots.map((item, i) => i === index ? { ...slot, [key]: e.target.value } : item))} />
            </label>
          ))}
          <button type="button" onClick={() => change(slots.filter((_, i) => i !== index))}>
            Remove slot {index + 1}
          </button>
        </div>
      ))}
      <button type="button" disabled={slots.length >= 21}
        onClick={() => change([...slots, { days: "", hours: "" }])}>
        + Add {languages[language]} slot
      </button>
    </div>
  );
}

export function Preview({ row, fields, language }: { row: Row; fields: Labels; language: Language }) {
  return (
    <dl className="grid gap-2">
      {Object.entries(fields).map(([key, label]) => {
        const value = localized(row, key, language);
        if (!value.length) return null;
        return (
          <div key={key}>
            <dt>{label}</dt>
            <dd lang={value === translation(row, key, language) ? language : "en"}>
              {typeof value === "string" ? value : value.map(slot => `${slot.days} · ${slot.hours}`).join("\n")}
            </dd>
          </div>
        );
      })}
    </dl>
  );
}

export function TranslationFields<T extends Row>({ row, fields, change, children }: {
  row: T; fields: Labels; change: (value: T) => void; children?: ReactNode;
}) {
  const [language, setLanguage] = useState<Language>("mr");
  return (
    <>
      <p>Required fields are marked *. Leave translations blank to show the English text instead.
        Preserve official names and qualifications.</p>
      {locales.map(lang => {
        const gaps = missing(row, Object.keys(fields), lang);
        return gaps.length ? (
          <p key={lang} className={s.warning}>Missing {languages[lang]}: {gaps.map(key => fields[key]).join(", ")}</p>
        ) : null;
      })}
      {Object.entries(fields).map(([key, label]) => (
        <fieldset className={s.group} key={key}>
          <legend>{label}</legend>
          <div className="grid gap-3 md:grid-cols-3">
            {locales.map(lang => {
              const value = translation(row, key, lang);
              const edit = (next: string | Slot[]) => change(updateTranslation(row, key, lang, next));
              if (key === "consultation_timings") return (
                <Schedule key={lang} language={lang} slots={Array.isArray(value) ? value : []} change={edit} />
              );
              const mandatory = lang === "en" && required.includes(key);
              const props = {
                lang, value: String(value), required: mandatory, "aria-label": `${label} · ${languages[lang]}`,
                maxLength: required.includes(key) ? 200 : 1000,
              };
              return (
                <label key={lang}>{languages[lang]}{mandatory && " *"}
                  {multiline.includes(key)
                    ? <textarea rows={3} {...props} onChange={e => edit(e.target.value)} />
                    : <input {...props} onChange={e => edit(e.target.value)} />}
                </label>
              );
            })}
          </div>
        </fieldset>
      ))}
      <details>
        <summary>Preview changes</summary>
        <div className="grid gap-4 p-3">
          <div className="flex flex-wrap gap-2">
            {locales.map(lang => (
              <button key={lang} type="button" aria-pressed={language === lang}
                onClick={() => setLanguage(lang)}>{languages[lang]}</button>
            ))}
          </div>
          <Preview row={row} fields={fields} language={language} />
          {children}
        </div>
      </details>
    </>
  );
}
