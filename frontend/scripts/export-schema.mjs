import { writeFileSync } from "node:fs";
import { extractionSchemas } from "../lib/tariff-import.ts";

writeFileSync(
  new URL("../../shared/tariff-extraction.v1.json", import.meta.url),
  `${JSON.stringify(extractionSchemas(), null, 2)}\n`,
);
