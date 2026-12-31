# Standalone clinic API

This stack is independent of the repository's original Next.js/Supabase app. It uses
PostgreSQL 17, FastAPI, SQLAlchemy 2.0, asyncpg and Alembic. No Supabase credentials,
database reset, or migration of existing users are required.

## Local setup (PowerShell)

Start Docker Desktop and install `uv`, Python 3.12+ and Node 24. From the repository root:

```powershell
docker compose up -d --wait
# Existing volumes only: bootstrap the restricted print login once, before Alembic.
docker compose exec -T db psql -U clinic_migrator -d clinic -f /docker-entrypoint-initdb.d/02-print-role.sql
cd backend
uv sync --locked
uv run alembic upgrade head
$env:DEMO_PASSWORD = Read-Host "Local demo password (12–128 characters)"
uv run python -m scripts.seed_demo
uv run uvicorn app.main:app --host 127.0.0.1 --port 8000 --no-proxy-headers
```

In another terminal, from `frontend/`, run `npm ci` and `npm run dev`.
Open [Dr. Deshmukh](http://dr-deshmukh.localhost:3000), [staff login](http://app.localhost:3000/login)
or [API docs](http://127.0.0.1:8000/docs). The original app can use `npm run dev -- --port 3001`
from the root with its own local URL configuration. See [frontend setup](../frontend/README.md).

The seed creates `owner@deshmukh.test`, `staff@deshmukh.test` and `admin@platform.test`
using the supplied local password. Running it again with a different password changes
only the fixture passwords. It won't republish or duplicate rates. The registration
numbers, contacts, doctors and prices are fictional. Never run it against hosted data.
`deshmukh.example.test` is a preverified **local fixture only**; Playwright maps it to
loopback. To test manually, resolve that name to 127.0.0.1 locally.

`backend/.env.example` lists local defaults. The Compose service binds only `127.0.0.1:5433`
and uses a dedicated volume. If customizing `CLINIC_DB_PORT`, `CLINIC_RUNTIME_PASSWORD`
or `CLINIC_MIGRATOR_PASSWORD` before first startup, update the corresponding URLs too.
Compose initialization only runs on a fresh volume. `docker compose down` preserves data.

## API boundaries

- `GET /health` is liveness; `GET /api/v1/health` checks schema access.
- `GET /api/v1/public/establishments/resolve?host=dr-deshmukh.localhost:3000`
  exposes published public fields only. `/slug` under the same prefix is a lightweight
  routing lookup. Unknown, unverified, unpublished and disabled sites return 404.
- `POST /api/v1/auth/login` accepts JSON `email` and `password`. Use the returned
  short-lived bearer token for `/api/v1/auth/me` and private APIs. Never send tokens
  to clinic hosts. Credentials are hashed with Argon2id. Sign-out drops the host-only
  cookie; a previously issued JWT expires after 15 minutes by default. Login permits
  ten failed or in-flight attempts per normalized email in five minutes. Successful
  checks release their reservation. Enforce client-IP quotas at the trusted ingress
  before Next.js; FastAPI sees a shared frontend peer, not individual browsers.
- A platform superadmin provisions an establishment with its first owner via
  `POST /api/v1/establishments`, manages tier and activation, and cannot use clinic
  data routes. Owner and staff accounts belong to exactly one clinic. Staff can
  manage appointments and use eligible billing workflows. Owners edit the profile
  and practitioners. Owners and `clinic_admin` accounts
  manage draft rates, imports, publication and posters. `DELETE` archives.
  Lists accept `limit` and UUID `cursor`, and return `items` and `next_cursor`.
- To activate a custom domain, set `custom_domain`, read the owner's
  `GET /api/v1/establishments/{id}/domain-challenge`, publish the DNS TXT record,
  then call `POST /api/v1/establishments/{id}/verify-domain`. Changing the domain
  clears verification. DNS routing and TLS provisioning are separate deployment steps.
- `POST /api/v1/tariff-versions/publish` takes the reviewed `draft_id` and `revision`
  from `GET /api/v1/ai/parse-tariffs`, freezes that draft, queues its A4 poster and creates the next one.
  Refresh item IDs after publishing. The database stores integer paise; use decimal
  strings for `*_inr` on the wire. Published standard rate is the hard cap. Optional
  bounds are staff metadata. A cancelled invoice has at most one replacement, including
  drafts. For a subsequent correction, cancel and replace the latest invoice in that chain.

## Bills, estimates and patient PDFs

Apply Alembic through `010_patient_print` **before** starting the updated API and
worker. Rebuild the `tariffs` Compose profile as below. Sign in on the staff host
and open `/dashboard/billing`. Practice and Hospital clinics need published rates.
Staff, clinic admins and owners can issue estimates and invoices. Only admins and
owners can cancel or reissue. A Starter plan returns 402.

- Use `/api/v1/billing/rates` for published IDs; `/tariff-items` is the draft.
  Prices are integer paise. Create drafts under `/api/v1/estimates` or
  `/api/v1/bills`, then add or remove `/lines`. Send the reviewed record's
  `revision` UUID as `X-Draft-Revision` on `/issue` or `/finalize`. For
  finalization also send a fresh UUID `Idempotency-Key` and reuse it on retries
  of that exact request. On 409 reload the record and review it before proceeding.
- Record a signed decision at `/estimates/{id}/decision`. This records who
  decided, their relationship, method and timestamp; it does **not** capture
  a signature image. Keep the signed original. Only consented lines for the same
  patient name and phone and tariff version can be used for additional charges.
  Check the estimate number, especially for namesakes. Finalized quantities count
  across invoices. A cancellation releases the allocation. An emergency requires
  a printed reason. Neither path overrides a matching listed price.
- `/bills/{id}/cancel` requires a reason. `/reissue` creates an empty linked draft
  at current prices. If a replacement draft is superseded, explicitly reissuing
  from the original restarts that draft without its old charges. Issued documents
  retain their original clinic details; legacy invoices without a snapshot remain
  readable but cannot be reprinted.
- `POST /api/v1/documents` accepts `kind` (`bill` or `estimate`), `record_id`
  and `format` (`a4` or `thermal`, 80 mm). Poll and download as for posters
  below. Only finalized invoices and issued or decided estimates are printable.
  Cancellation or recording a decision invalidates previously generated copies.
  Existing files already downloaded to staff devices cannot be revoked.

For production, provision a separate `clinic_print` LOGIN before migration 010
with no memberships, elevated privileges, or direct table grants. Set
`PATIENT_PRINT_DATABASE_URL` **only on the worker**, pointing to that login on
the same database. The API keeps `clinic_runtime`. Compose initializes the
local login using `CLINIC_PRINT_PASSWORD`; set it consistently when overriding.
Do not use local defaults outside development. Use private encrypted regional
storage, redact query strings and never log billing bodies. Patient jobs are
reused for one hour, with five minutes for outstanding download tickets. The
worker sweeps `patient-print/` objects older than two hours every 15 minutes.
Configure a separate short storage lifecycle backstop for that prefix and
monitor failed jobs and purge failures. These are temporary print copies, not
the authoritative financial records. Migration 009 refuses a lossy downgrade
once patient history exists; back up and test recovery before rollout.

## Tariff onboarding

After applying migrations and installing the standalone frontend, run
`docker compose --profile tariffs up -d --build storage worker` from the repo root.
This enables private local SeaweedFS and the Python worker with Linux PDF dependencies.
Open `http://app.localhost:3000/dashboard/tariffs` as an owner. Use the template with
`code,category,name_en,name_mr,name_hi,price_text` (quote grouped amounts), approve,
apply, then separately publish. Only an owner can activate a hidden site or grant
tariff administration to an existing staff email. Hidden-site posters omit the QR;
activation queues a fresh copy. An authenticated download always checks the current
version and session. Do not issue public links to staged documents.

Set `TARIFF_IMPORTS_ENABLED=false` on the API to pause new submissions and retries.
The default daily allowance is 10 per establishment (IST). The AI flag defaults off.
Use only synthetic data locally. For production, use a private, encrypted, **unversioned**
S3 bucket in Mumbai, a seven-day lifecycle on `imports/` as a backstop and no replicas
outside India. Verify the application, worker, database, storage, backups, logs and
telemetry remain in India before setting `TARIFF_INDIA_VERIFIED=true` and `TARIFF_BUCKET`
on the API and worker. Limit ingress to 11 MiB including multipart overhead. Run the
worker as a separate service, restricted to the private database, storage and approved
regional inference endpoint. No production secrets belong in Compose.

Follow the [regional provider and clinical review gates](app/services/ai/README.md)
before enabling AI. Pilot with synthetic or approved, de-identified clinic, lab and
hospital cards. Require all reference rows accounted for or flagged, no unflagged wrong
prices, preserved abbreviations and bilingual clinical review. Check printed pages and
scan the QR against the live version. Record the model and glossary versions with sign-off.
Monitor queue age, failed leases, review corrections, provider usage, poster delay and
purge errors. Alert on imports older than seven days; the worker purges every 15 minutes.
Never log source material or provider responses. Disable AI and restart workers if
quality or residency checks fail; publish a corrected draft to supersede bad rates.

## Private clinic posters

Poster support starts at `008_poster_jobs`; run all migrations for the current worker.
Use the same private storage, fonts and Linux worker as tariff onboarding above.
The existing automatic A4 publication and public rate card do not depend on this queue.

1. As a clinic owner or clinic admin, `POST /api/v1/documents` with
   `{"kind":"poster_rates","format":"a3"}`. Allowed kinds: `poster_rates`,
   `poster_doctors`, `poster_rights`. Sizes: `a3`, `a4`. No tenant ID is accepted.
   Rates use only the current published version. Rates and rosters require 1–2,000
   active entries; an empty or oversized source returns 409 without truncation.
   A roster or rights poster needs no published tariff.
2. A `202` response includes `id` and `status`. Poll `GET /api/v1/documents/{id}`
   with backoff while `queued`. Identical requests reuse the same job for up to
   one day. `ready` includes a relative `download_url`: use the same authenticated
   account to fetch it within five minutes, or request status for a fresh link.
   Redact query strings in access logs. Never put a staff bearer token in the URL.
3. If a source changes or the job expires, request a new copy. Already issued
   tickets survive the daily refresh only for unchanged sources. A confirmed
   missing object triggers a retry; temporary storage failures return 503 without
   replacing the file. A failed render gets at most three attempts;
   after the last failure wait 90 seconds before requesting another render.
   The worker purges private objects older than seven days, including abandoned
   uploads. Configure the same lifecycle backstop for `posters/private/` only,
   **not** for the entire `posters/` prefix.

Patient rights posters are **drafts for review**, not approved for display. Verify
the Marathi and Hindi summary with fluent reviewers before release. When revising
the text or its approval state, change the template and bump the source revision
in `clinic.poster_source` via a new migration to invalidate cached downloads.

## Checks

```powershell
uv run alembic check
uv run ruff format --check .
uv run ruff check .
uv run pytest -q
uv run pytest -q -s tests/browser_stack.py
```

The browser harness seeds a disposable local database, uses memory storage and runs
Playwright on port 3187 (override `E2E_PORT`). On Windows without Pango, run
`docker build --target poster-tests -t clinic-print-test -f backend/docker/worker.Dockerfile .`
from the root and set `$env:E2E_PRINT_DOCKER='1'` before the browser test. This
runs the real renderer offline in Linux. Set `$env:E2E_BILLING_ONLY='1'` to run
only the estimate, consent, bill, PDF, cancellation and reissue journey.

Tests create a randomly named local database, upgrade/downgrade/upgrade, exercise real
RLS as `clinic_runtime`, then drop only that test database. If overriding the default
Compose credentials, set `TEST_MIGRATION_URL` for a local role with `CREATEDB` and
the same host/port as `DATABASE_URL`. With the API running use `npm run api:generate`
in `frontend/` after contract changes, then `npm run api:check`.

## Deployment prerequisites

Provision PostgreSQL in Mumbai with TLS, backups and a tested restore. Provision
`clinic_runtime` as a non-owner without `BYPASSRLS`, superuser rights or membership
in privileged roles. The **isolated migration job** needs a trusted function owner
capable of performing the explicit cross-tenant lookups under forced RLS. Do not give
the API process migration credentials. Use a separate, controlled operation to
bootstrap a real platform admin; do not reuse demo accounts.

Set `ENVIRONMENT=production`, `DATABASE_URL`, `ROOT_DOMAIN`, `STAFF_ORIGIN` and a
high-entropy `JWT_SECRET` shared by replicas through a secret manager. The random local
key changes on process restart. Keep the API private behind the frontend. Configure
trusted ingress, rate limits, request-size limits and TLS for wildcard and verified
custom domains. Review translated content with fluent clinical speakers and confirm
legal requirements before launch. Registration dates alone do not certify compliance.
