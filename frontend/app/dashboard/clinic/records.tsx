import { useState, type ReactNode } from "react";
import type { Controls } from "./editor";
import { changes, request, type Doctor, type Profile, type Rate } from "./service";
import { locales, missing } from "./translations";

export function useRecord<T extends Doctor | Profile | Rate>(saved: T, controls: Controls) {
  const [row, set] = useState(saved);
  function change(next: T) {
    controls.setDirty(Object.keys(changes(saved, next)).length > 0);
    set(next);
  }
  function save(resource: "profile" | "practitioners" | "rates", message: string) {
    if (!row.is_active && saved.is_active &&
      !window.confirm(resource === "rates" ? "Hide this service when published?" : "Hide this practitioner now?")) return;
    controls.run(async () => {
      if (saved.id) {
        const path = resource === "profile" ? resource : `${resource}?id=${saved.id}`;
        await request(path, "PATCH", changes(saved, row));
      } else {
        const payload = Object.fromEntries(Object.entries(row).filter(([key]) => !["id", "version_id"].includes(key)));
        await request(resource, "POST", payload);
      }
      return message;
    });
  }
  return { row, change, save };
}

export function Records<T extends Doctor | Rate>({ items, blank, title, fields, label, controls, children }: {
  items: T[]; blank: T; title: string; fields: Record<string, string>; label: (row: T) => string;
  controls: Controls; children: (item: T) => ReactNode;
}) {
  const [query, setQuery] = useState("");
  const [incomplete, setIncomplete] = useState(false);
  const [id, setId] = useState("");
  const selected = id === "new" ? blank : items.find(item => item.id === id);
  const keys = Object.keys(fields);
  const match = query.trim().toLowerCase();
  const results = selected ? [] : items
    .filter(item => !match || label(item).toLowerCase().includes(match))
    .map(item => ({
      item, gaps: locales.reduce((count, lang) => count + missing(item, keys, lang).length, 0),
    }))
    .filter(({ gaps }) => !incomplete || gaps);
  function choose(next: string) {
    if (controls.dirty && !window.confirm("Discard your unsaved changes?")) return;
    controls.setDirty(false);
    setId(next);
  }
  return (
    <div className="grid gap-5">
      {selected ? (
        <div key={id} className="grid gap-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3>{selected.id ? label(selected) : `New ${title}`}</h3>
            <button type="button" onClick={() => choose("")}>Back to list</button>
          </div>
          {children(selected)}
        </div>
      ) : (
        <>
          <div className="flex flex-wrap items-end gap-3">
            <label className="grow">Search by name{title === "service" && " or code"}
              <input type="search" value={query} onChange={e => setQuery(e.target.value)} />
            </label>
            <button type="button" onClick={() => choose("new")}>+ Add {title}</button>
          </div>
          <label><input type="checkbox" checked={incomplete} onChange={e => setIncomplete(e.target.checked)} />
            Missing translations only
          </label>
          <label>Choose a {title} to edit · {results.length} of {items.length}
            <select value="" disabled={!results.length} onChange={e => choose(e.target.value)}>
              <option disabled value="">{results.length ? `Select ${title}` : "No results"}</option>
              {results.map(({ item, gaps }) => (
                <option key={item.id} value={item.id}>
                  {label(item)}{item.is_active ? "" : " · Hidden"}{gaps ? ` · ${gaps} missing` : ""}
                </option>
              ))}
            </select>
          </label>
        </>
      )}
    </div>
  );
}
