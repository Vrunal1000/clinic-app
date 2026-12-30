# Standalone clinic API

This stack is independent of the repository's original Next.js/Supabase app. It uses
PostgreSQL 17, FastAPI, SQLAlchemy 2.0, asyncpg and Alembic. No Supabase credentials,
database reset, or migration of existing users are required.

## Local setup (PowerShell)

Start Docker Desktop and install `uv`, Python 3.12+ and Node 24. From the repository root:

```powershell
docker compose up -d --wait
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
  data routes. Owner and staff accounts belong to exactly one clinic. Staff have read
  access; only owners edit the profile, practitioners and draft rates. `DELETE` archives.
  Lists accept `limit` and UUID `cursor`, and return `items` and `next_cursor`.
- To activate a custom domain, set `custom_domain`, read the owner's
  `GET /api/v1/establishments/{id}/domain-challenge`, publish the DNS TXT record,
  then call `POST /api/v1/establishments/{id}/verify-domain`. Changing the domain
  clears verification. DNS routing and TLS provisioning are separate deployment steps.
- `POST /api/v1/tariff-versions/publish` freezes the draft and creates the next one.
  Refresh item IDs after publishing. The database stores integer paise; use decimal
  strings for `*_inr` on the wire. Published standard rate is the hard cap. Optional
  bounds are staff metadata. A cancelled invoice has at most one replacement, including
  drafts. For a subsequent correction, cancel and replace the latest invoice in that chain.
  The bill tables are a foundation, not a billing API:
  unlisted charges and consent overrides are disabled pending a full estimate workflow.

## Checks

```powershell
uv run alembic check
uv run ruff format --check .
uv run ruff check .
uv run pytest -q
```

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
