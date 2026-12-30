"use client";

import { Search } from "lucide-react";
import { useRef, useState } from "react";
import type { Rate } from "../../../lib/api";
import { copy } from "../../../lib/copy";
import { displayRate, matchesRate, type Language } from "../../../lib/storefront";

export function Rates({ tariffs, lang }: { tariffs: Rate[]; lang: Language }) {
  const t = copy[lang];
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<Rate["category"] | "">("");
  const input = useRef<HTMLInputElement>(null);
  const categories = [...new Set(tariffs.map((rate) => rate.category))];
  const results = tariffs.filter((rate) => matchesRate(rate, query, category));
  if (!tariffs.length) return <p className="empty">{t.unpublished}</p>;

  return (
    <>
      <div className="search">
        <Search size={20} aria-hidden="true" />
        <input
          ref={input} type="search" aria-label={t.search} placeholder={t.search}
          value={query} onChange={(event) => setQuery(event.target.value)}
        />
      </div>
      <div role="group" aria-label={t.filter} className="filters">
        {(["", ...categories] as const).map((item) => (
          <button key={item} type="button" aria-pressed={item === category} onClick={() => setCategory(item)}>
            {item ? t[item] : t.all}
          </button>
        ))}
      </div>
      <span role="status" className="sr-only">{t.results}: {results.length}</span>
      {results.length ? (
        <table>
          <caption className="sr-only">{t.rates}</caption>
          <thead><tr><th scope="col">{t.service}</th><th scope="col">{t.price}</th></tr></thead>
          <tbody>
            {results.map((rate) => {
              const description = rate[`description_${lang}`] || rate.description_en;
              return (
                <tr key={rate.code}>
                  <th scope="row">
                    <span lang={rate[`name_${lang}`] ? lang : "en"}>{rate[`name_${lang}`] || rate.name_en}</span>
                    {description && <small lang={rate[`description_${lang}`] ? lang : "en"}>{description}</small>}
                  </th>
                  <td>{displayRate(rate.standard_rate_inr)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      ) : (
        <div className="empty">
          <p>{t.none}</p>
          <button data-reset className="text-link" onClick={() => {
            setCategory("");
            setQuery("");
            input.current?.focus();
          }}>{t.clear}</button>
        </div>
      )}
    </>
  );
}
