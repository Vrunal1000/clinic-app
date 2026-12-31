# Tariff extraction v1

Run `app.services.ai.extract(content, mapping=None)` synchronously **inside the worker's
isolated subprocess**, never in a request handler or an open database transaction. The
caller owns private storage, per-establishment daily IST quotas, worker deadline, memory
limits, retries, cancellation, retention and redaction of subprocess output. Do not log
arguments, exception chains, headers, response bodies, source rows or environment variables.

`extract` returns `list[ExtractedRow]`; use `row.model_dump(mode="json")`. It raises
`ExtractionError` with safe `.code`, `.headers` for `MAPPING_REQUIRED`, and optional
one-based `.page` or `.chunk` for failed inference. A failure discards the entire result.
`parse_price(str)` returns integer paise or `None`. `clinical_flags(en, mr, hi)` compares
protected abbreviations, numbers, clinical qualifiers and ambiguous terms independently.
These checks are not medical validation.

## Input and review

- UTF-8 CSV (optional BOM; comma, semicolon or tab), XLSX and BIFF Excel XLS use the
  first nonblank row on each worksheet as headers. Map canonical `code`, `category`,
  `name_en`, `name_mr`, `name_hi`, `price_text` to exact displayed header labels.
  At least one name and the standard rate must be identifiable. Ambiguous sheets
  are mapped individually; reprocessing preserves previous sheets' choices.
  No formulas, macros, external workbook references or encrypted workbooks. Source
  values are cell contents, not Excel styles, display formats or screenshots.
- JPEG/PNG and every PDF page use regional vision. Only normalized JPEG pixels and
  locally extracted page text go to vision. All visual prices have `verify_price`.
  Unmatched digital text and reported skips become separate `skipped` rows, never
  automatic approvals. Empty, truncated or wrong-page responses fail the job. Scans
  have no independent text layer: humans must check the original for omissions.
- Translations use separate batches of at most 25 rows, sending **only** a transient
  row index, supplied names, missing language codes and the static glossary. A name
  containing possible currency or numbers (except known terms such as HbA1c) is held
  for manual review. Source names cannot be overwritten. All prices and original
  evidence stay out of translation requests. Names must not contain patient data.
- Limits: 10 MiB, 1,000 nonempty candidate/skip rows total, 32 sheets, 5,000 physical
  rows per sheet, 64 columns, 512 ZIP entries and 32 MiB expanded XLSX. Up to 10 PDF
  pages; 20 MP per image/render, 100 MP total, 16,000 characters per text layer.
  Per job: 50 requests, 512,000 total tokens with conservative preflight reservations
  and reported usage reconciliation; output caps 16,384 (vision) / 8,192 (translation).
  No in-process retries. Each HTTP operation times out after 40 seconds.

## Regional deployment gate

Complete trilingual spreadsheets need no credentials. Enable the worker's
`TARIFF_AI_ENABLED` flag only after the checks below. The AI path fails closed with
`AI_NOT_CONFIGURED` unless the worker process has:

- `TARIFF_AI_INDIA_VERIFIED=true`: operator attestation **after** verifying India-only
  storage and backups, processing, network egress, telemetry, model availability and
  contractual no-training/no-out-of-region routing. Setting this variable does not
  itself establish those guarantees.
- `TARIFF_AI_PROJECT`: approved Google Cloud project ID.
- `TARIFF_AI_TOKEN`: short-lived access token injected and rotated outside the process,
  with minimal inference permissions. No credential discovery or token refresh here.

Only `https://asia-south1-aiplatform.googleapis.com`, location `asia-south1` (Mumbai),
Vertex AI `gemini-3.5-flash:generateContent` is permitted. Google documents
[India processing](https://cloud.google.com/vertex-ai/generative-ai/docs/learn/data-residency)
for this [model and region](https://cloud.google.com/vertex-ai/generative-ai/docs/models/gemini/3-5-flash)
**only with Single Zone Provisioned Throughput**. The worker requests
[dedicated capacity](https://cloud.google.com/vertex-ai/generative-ai/docs/use-provisioned-throughput)
on every call, without pay-as-you-go spillover. No global endpoint, redirects,
environment proxies, tools, search, storage connectors or model fallback. Restrict
worker egress independently. Keep AI disabled until the regional model, exact schema
and privacy conditions have been validated in the deployment project.

The candidate Marathi/Hindi glossary in `rules.py` **has not received clinical sign-off**.
Every generated row carries `glossary_review` until the deployment explicitly sets
`TARIFF_AI_APPROVED_GLOSSARY=mr-hi-1` after documented bilingual clinician approval.
Increment the version whenever terms change. Review the model on labelled samples
before rollout; automated checks cannot establish clinical correctness.

## Shared contract

From `frontend/`, run `node scripts/export-schema.mjs` (Node 24) after changing
`lib/tariff-import.ts`. Keep the Pydantic models synchronized. Ship
`shared/tariff-extraction.v1.json` alongside `backend/` in the same repository layout;
the worker reads its `vision` and `translations` schemas for structured output.
The `row` schema is for the extracted row before application-specific review metadata.
Both test suites consume `shared/tariff-extraction.v1.fixtures.json`. Provider tests
use synthetic documents and a mocked HTTP transport; they never call live inference.
