import { z } from "zod";

const name = z.string().max(200);
const confidence = z.number().min(0).max(1);
const page = z.int().min(1).max(10);
const source = z.string().min(1).max(4096);
const transliterations = { transliteration_mr: name, transliteration_hi: name };
const observed = {
  source_text: source,
  code: z.string().max(40),
  category: z.enum(["consultation", "procedure", "investigation", "room", "package"]).nullable(),
  name_en: name,
  name_mr: name,
  name_hi: name,
  price_text: z.string().max(200),
  confidence,
};

export const extractedRow = z.strictObject({
  ...observed,
  ...transliterations,
  source_page: page.nullable(),
  translated: z.array(z.enum(["en", "mr", "hi"])).max(3),
  flags: z.array(z.string().min(1).max(64)).max(32),
});
export type ExtractedRow = z.infer<typeof extractedRow>;

// The provider cannot choose provenance, review flags or generated-language markers.
const vision = z.strictObject({
  page,
  complete: z.boolean(),
  rows: z.array(z.strictObject(observed)).max(1000),
  skipped: z.array(source).max(1000),
});
const translations = z.strictObject({
  items: z.array(z.strictObject({
    id: z.int().min(0).max(999),
    en: name, mr: name, hi: name,
    ...transliterations,
    confidence,
  })).min(1).max(25),
});

export function extractionSchemas() {
  return {
    version: 1,
    row: z.toJSONSchema(extractedRow),
    vision: z.toJSONSchema(vision),
    translations: z.toJSONSchema(translations),
  };
}
