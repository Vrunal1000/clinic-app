# Standalone clinic PDFs

## First release: private posters (PRD §§6.4, 7.1, 8.3)

Keep publication, the automatic A4 tariff job, the public rate card and the existing
staff A4 download compatible. Add on-demand A3/A4 rate, practitioner and patient
rights posters. A doctor roster and a rights poster do not require a published tariff.
Do not couple their availability to tariff publication or change public permissions.

- Only active clinic owners and clinic admins can request, inspect or download posters.
  Use the authenticated establishment, never a caller-supplied tenant or storage key.
  Reject unsupported kind/format pairs. Return 404 for another clinic's document.
- POST `/api/v1/documents` queues a private render. GET by ID reports queued, ready or
  failed. A ready result points to an authenticated download valid for five minutes.
  Recheck authorization and current source data on download. Do not return S3 paths.
- Coalesce identical requests. Use the existing PostgreSQL worker pattern: limited
  attempts, expiring leases and conditional completion. Render outside transactions.
  A changed source must not allow a stale or late result to be served. Keep generated
  objects private and expire abandoned artifacts. No patient or document content in logs.
- Render fixed, escaped templates offline with bundled Latin and Devanagari fonts.
  Print only active rates from the current published version, exact integer-paise
  amounts, the version and IST publication time. Use the configured clinic URL for
  the QR only if the site is live. List active practitioners in display order with
  qualifications, council and registration number. Never silently truncate a roster.
- Reuse the existing trilingual patient rights summary. Its Marathi and Hindi copy
  is explicitly awaiting review. Mark output as a draft until approved; do not
  represent it as an official or legally reviewed translation.

## Acceptance

Check actual PDF page dimensions, multilingual text, page breaks, repeated headings,
escaped text and QR inclusion. Exercise role checks, forced row-level security,
duplicate requests, stale sources, expired links, failed renders and cross-clinic
access against disposable PostgreSQL. Verify migrations in both directions, update
generated API types and run existing poster and document regression tests.

## Next release: patient documents (PRD §§6.3, 6.6)

The standalone bill tables support listed charges only. Implement issued estimates,
consent decisions, caps and audited lifecycle transitions before enabling additional
charges. Render only persisted, authorized snapshots of issued estimates and finalized
bills, with cancellation and reissue handling, exact totals, emergency reasons,
Practice/Hospital plan checks and private A4 and 80 mm output. Never accept a
client-computed invoice as the printable source. Keep patient files out of poster
jobs, public routes and shared caches.
