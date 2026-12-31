import type { Locale } from "@/lib/hosts";

/** Must match the tariff_unit_known database constraint. */
export const UNIT_NAMES: Record<string, Record<Locale, string>> = {
  "per visit": { en: "per visit", mr: "प्रति भेट", hi: "प्रति विज़िट" },
  "per sitting": { en: "per sitting", mr: "प्रति सत्र", hi: "प्रति सत्र" },
  "per test": { en: "per test", mr: "प्रति तपासणी", hi: "प्रति जाँच" },
  "per procedure": { en: "per procedure", mr: "प्रति प्रक्रिया", hi: "प्रति प्रक्रिया" },
  "per day": { en: "per day", mr: "प्रति दिवस", hi: "प्रति दिन" },
  "per hour": { en: "per hour", mr: "प्रति तास", hi: "प्रति घंटा" },
  "per item": { en: "per item", mr: "प्रति नग", hi: "प्रति नग" },
};

export const unitName = (unit: string, locale: Locale) => UNIT_NAMES[unit]?.[locale] ?? unit;
