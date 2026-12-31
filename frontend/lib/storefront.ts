import type { Rate } from "./api";

export const languages = { en: "English", mr: "मराठी", hi: "हिन्दी" } as const;
export type Language = keyof typeof languages;
export type Query = Record<string, string | string[] | undefined>;

export function language(input: unknown): Language {
  return input === "mr" || input === "hi" ? input : "en";
}

export function languageUrl(query: Query, lang: Language, basePath = "") {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (key === "lang" || value === undefined) continue;
    for (const item of [value].flat()) params.append(key, item);
  }
  const path = `${basePath}/${lang}`;
  return params.size ? `${path}?${params}` : path;
}

export function isDemo(registration: string | null | undefined, councilIds: string[]) {
  return [registration, ...councilIds].some((id) => id?.startsWith("DEMO-"));
}

export function matchesRate(rate: Rate, query: string, category: Rate["category"] | "") {
  if (category && rate.category !== category) return false;
  const text = query.trim().normalize().toLowerCase();
  return !text || [
    rate.code, rate.name_en, rate.name_mr, rate.name_hi,
    rate.description_en, rate.description_mr, rate.description_hi,
  ].some((value) => value?.normalize().toLowerCase().includes(text));
}

export function displayRate(value: string) {
  const [whole, fraction] = value.split(".");
  const rupees = BigInt(whole).toLocaleString("en-IN");
  return `₹${rupees}${fraction && !/^0+$/.test(fraction) ? `.${fraction.padEnd(2, "0")}` : ""}`;
}

export function displayDate(value: string, lang: Language) {
  return new Intl.DateTimeFormat(`${lang}-IN`, {
    day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata",
  }).format(new Date(value));
}
