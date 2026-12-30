"use client";

import { useDeferredValue, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { unitName } from "@/features/tariff/units";
import type { Locale } from "@/lib/hosts";
import { formatRupees } from "@/lib/money";
import type { TariffCategory, TariffItem } from "./data";
import { localName, type Dictionary } from "./dictionary";

const CATEGORIES: TariffCategory[] = ["opd", "procedure", "lab_test", "bed_room"];

export function RateCard({ items, locale, t }: { items: TariffItem[]; locale: Locale; t: Dictionary }) {
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<TariffCategory | "all">("all");
  const needle = useDeferredValue(query).trim().toLocaleLowerCase();

  const visible = useMemo(
    () =>
      items.filter(
        (item) =>
          (category === "all" || item.category === category) &&
          [item.name_en, item.name_mr, item.name_hi, item.code].some((v) => v.toLocaleLowerCase().includes(needle)),
      ),
    [items, category, needle],
  );

  return (
    <div className="space-y-4">
      <label className="block max-w-md">
        <span className="mb-1 block text-sm font-medium">{t.search}</span>
        <Input type="search" value={query} onChange={(e) => setQuery(e.target.value)} />
      </label>
      <div className="flex flex-wrap gap-2">
        {(["all", ...CATEGORIES] as const).map((value) => (
          <Button
            key={value}
            type="button"
            variant={category === value ? "default" : "outline"}
            aria-pressed={category === value}
            onClick={() => setCategory(value)}
          >
            {t[value]}
          </Button>
        ))}
      </div>
      <p role="status" className="sr-only">{visible.length}</p>
      {visible.length === 0 ? (
        <p>{t.noMatch}</p>
      ) : (
        <table className="w-full border-collapse text-left">
          <thead>
            <tr className="border-b-2">
              <th scope="col" className="py-2 pr-4">{t.service}</th>
              <th scope="col" className="py-2 text-right">{t.rate}</th>
            </tr>
          </thead>
          <tbody>
            {visible.map((item) => (
              <tr key={item.id} className="border-b align-top">
                <th scope="row" className="py-3 pr-4 font-normal">
                  {localName(item, locale)}
                  <span className="block text-sm text-muted-foreground">
                    {t[item.category]}{item.unit && ` · ${unitName(item.unit, locale)}`}
                  </span>
                </th>
                <td className="py-3 text-right font-semibold tabular-nums whitespace-nowrap">{formatRupees(item.price_paise)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
