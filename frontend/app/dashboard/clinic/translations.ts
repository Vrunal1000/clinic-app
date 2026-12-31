import type { components } from "../../../lib/generated";

export const languages = { en: "English", mr: "Marathi", hi: "Hindi" };
export type Language = keyof typeof languages;
export const locales = Object.keys(languages) as Language[];
export type Slot = components["schemas"]["Slot"];
type Value = string | Slot[];
export type Translations = Partial<Record<"mr" | "hi", Record<string, Value | null>>>;
type Row = Record<string, unknown> & { translations?: Translations };

function column(key: string, language: Language) {
  return key === "name" || key === "description" ? `${key}_${language}` : key;
}

export function translation(row: Row, key: string, language: Language): Value {
  const field = column(key, language);
  const value = language === "en" || key !== field ? row[field] : row.translations?.[language]?.[field];
  return typeof value === "string" || Array.isArray(value) ? value : "";
}

function present(value: Value) {
  return Array.isArray(value) ? value.length > 0 : !!value.trim();
}

export function localized(row: Row, key: string, language: Language) {
  const value = translation(row, key, language);
  return present(value) ? value : translation(row, key, "en");
}

export function missing(row: Row, keys: string[], language: Language) {
  return keys.filter(key => {
    const value = translation(row, key, language);
    if (key === "consultation_timings") {
      return value.length < Math.max(...locales.map(lang => translation(row, key, lang).length));
    }
    return !present(value) && locales.some(lang => present(translation(row, key, lang)));
  });
}

export function updateTranslation<T extends Row>(row: T, key: string, language: Language, value: Value): T {
  const field = column(key, language);
  if (language === "en" || field !== key) return { ...row, [field]: value };
  const translations = { ...row.translations };
  const values = { ...translations[language] };
  if (Array.isArray(value) ? value.length : value) values[field] = value;
  else delete values[field];
  if (Object.keys(values).length) translations[language] = values;
  else delete translations[language];
  return { ...row, translations };
}
