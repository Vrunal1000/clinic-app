# Patient documents implementation plan

**Goal:** Implement the [patient document design](../specs/2026-12-31-clinic-pdfs-design.md)
and PRD §§6.3, 6.6, 7.1 and 8.3 in the standalone application.

**Architecture:** Tenant-scoped PostgreSQL rules, typed FastAPI commands, a private
print queue and a staff-only Next.js dashboard. Use existing dependencies.

## Contract

- Practice and Hospital clinic members issue documents and record decisions.
  Only clinic owners and clinic admins cancel and reissue. Keep direct bill
  table writes restricted; use scoped commands for staff. Superadmins cannot bill.
- Under `/api/v1`, `GET /billing/rates` lists current active items as
  `{items:[{id,code,name_en,standard_rate_paise}],next_cursor}`. List endpoints
  accept `limit` (1–100) and `cursor` (UUID).
- `GET /bills`, `GET /estimates` return `{items, next_cursor}`. `GET /{collection}/{id}`
  and all successful writes return the full record including `lines`. Fields:
  `id`, `revision` (UUID), `patient_name`, `patient_phone` (empty string allowed), `status`,
  `number` (nullable integer), `total_paise`, `created_at`, `lines`; estimates
  include `reason`; bills include `cancel_reason` and `replaces_bill_id` (nullable).
  Lines include `id`, `description`, `quantity`, `unit_price_paise`, optional
  `kind`, `estimate_line_id`, `tariff_item_id`, `emergency_reason`.
- POST to either collection with `patient_name`, optional `patient_phone`,
  plus required `reason` for estimates. PATCH draft bills with patient fields.
  POST `/{collection}/{id}/lines` with `quantity`, `unit_price_paise` (strict
  integers). Estimate: `description` and optional `tariff_item_id`. Bill: `kind`
  tariff + `tariff_item_id`, additional + `estimate_line_id`, or emergency +
  `description` and `emergency_reason`. DELETE `.../lines/{line_id}`.
- POST `/estimates/{id}/issue`; POST `/estimates/{id}/decision` with `decision`
  (consented/declined), `name`, `relation`, `method` (signed_paper/signed_screen).
  Issue and finalize require `X-Draft-Revision` from the reviewed record.
  POST `/bills/{id}/finalize` with UUID `Idempotency-Key`, `/cancel` with
  `reason`, `/reissue` for a new draft on current rates. Draft/issued/consented/
  declined and draft/finalized/cancelled are lowercase.
- POST `/documents` with `{kind:"bill"|"estimate",record_id:UUID,format:"a4"|"thermal"}`.
  Use existing status and authenticated download contract. No patient fields in
  job messages, storage paths, logs or tickets. Access requires unchanged status.
- Internal SQL `clinic.patient_source(t uuid,k text,r uuid) RETURNS jsonb`
  (restricted to worker functions) returns null for ineligible records, otherwise
  the frozen print projection: `clinic` with `name_en,address,phone,registration_number`,
  `number`, `issued_at` (ISO string), `patient_name`, `patient_phone`, `status`,
  `total_paise`, `version` (tariff number), `lines` as above (always include
  `kind`, null allowed, and `emergency_reason`), estimate `reason` and `decision`
  (null or `{name,relation,method,decided_at}`). Only finalized bills and
  issued/consented/declined estimates. `render_patient(kind, paper, source) -> bytes`.

## Tasks and checks

1. Billing migration `009_billing`, API and tests: prove lifecycle, forced RLS,
   audit, concurrency, caps in all languages, consent quantity and replay behavior.
2. Isolated WeasyPrint layouts and Docker tests: pages, exact amounts, long text,
   consent and emergency details. No remote fetches or patient data in metadata.
3. Dashboard and same-origin staff gateway: test allowlists, validation, retries
   and download flow. Never persist patient data in browser storage.
4. Private print migration `010_patient_print`, dedicated `clinic_print` worker
   login and API: authorize at
   request, claim, finish and download. Test stale decisions, cancellation,
   wrong tenant, plan and role. Run migration round trip, regenerate types,
   verify regressions and obtain independent review before committing.
