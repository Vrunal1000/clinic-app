# PRD: Clinic compliance SaaS and patient storefront for Maharashtra

**Version 2, 30 Dec 2026. Status: awaiting confirmation.**

This describes the target system: a `frontend/` (Next.js) and `backend/` (FastAPI) monorepo. The code in the repository today is the earlier Next.js and Supabase build. Nothing is moved or rewritten until this document is confirmed.

## 1. Product and legal status

A multi-tenant B2B service for clinics, diagnostic labs and hospitals. Each gets a trilingual public storefront and a staff dashboard that keeps displayed rates, bills and registration details consistent with the Maharashtra Clinical Establishments (Registration and Regulation) Bill, 2026.

| Item | Position |
|---|---|
| Authoritative text | L.A. Bill No. LI of 2026, as amended by the Joint Committee, passed by the Assembly (16 Dec 2026) and Council (17 Dec 2026): `docs/legislation/Bill51of2026MH-as-passed.pdf` |
| Superseded text | July 2026 text as introduced: `docs/legislation/Bill51of2026MH.pdf`. Also the basis of the [PRS summary](https://prsindia.org/bills/states/the-maharashtra-clinical-establishments-registration-and-regulation-bill-2026). |
| In force? | No assent, commencement notification or rules found as of 30 Dec 2026. Commencement may be phased by category and system (s.1(2)). |
| Forms | Rate list, bill, certificate and charter display formats are "as may be prescribed". Templates must be changeable without altering stored data. |
| Applicability | s.2(1)(e) as passed includes private, State Government and local body establishments. It excludes Central Government, central public sector and Armed Forces establishments. |

Product copy must not say the law is in force, or that a tenant is "certified" or "guaranteed compliant". This is not legal advice; a lawyer must review section 2 before launch.

## 2. Obligations in the Bill

### 2.1 Public display

| ID | Clause | Obligation | Required where | Product feature |
|---|---|---|---|---|
| D1 | 11(1)(a) | Registration certificate, provisional or permanent | Premises | Certificate viewer and number badge (online copy is our choice) |
| D2 | 11(1)(b) | Rates for principal services, facilities, procedures and investigations in Marathi, Hindi and English | Premises | A3/A4 wall poster |
| D3 | 11(1)(b) | Publish the same rates | Website | Public rate card |
| D4 | 11(1)(c) | Names, qualifications and registration numbers of practising medical practitioners | Premises | Doctor directory (online copy is our choice) and doctors poster |
| D5 | 13(3) | Patient rights in the three languages | Premises | Charter poster (web page is our choice) |

Consultation timings, emergency contacts and a grievance block are product features, not statutory display items.

### 2.2 Billing

| ID | Clause | Obligation | Enforcement |
|---|---|---|---|
| B1 | 11(2) | Charge no more than the displayed rates | Database rejects any listed service priced above the published rate |
| B2 | 11(2) | Itemised bill to every patient | Bill generator |
| B3 | 11(2) | Detailed break-up on demand | Every bill shows each line, quantity and rate |
| B4 | 11(2) proviso | For additional charges from complications, procedures or facilities: written estimate and consent first, except in an emergency | Estimate, recorded consent, or emergency reason |

**Decision: consent never unlocks a higher price for a listed service.** The original brief asked for a consent flag when a rate exceeds the published tariff. The proviso covers additional charges only; B1 still applies.

### 2.3 Records and reporting

| ID | Clause | Obligation | v1 |
|---|---|---|---|
| R1 | 10(1)(c) | Maintain records and report as prescribed | Bills, estimates, consents, tariff history, audit log |
| R2 | 13(1)(b) | Patient access to medical records and copies | Out of scope; no clinical records are stored |
| R3 | 13(1)(h) | Discharge card | Out of scope |
| R4 | 13(1)(i) | Complaint register | Numbered register, no deletion |
| R5 | 19(2), 19(3) | Report ownership, name or management changes; apply afresh on category or location change | Reminder when these fields change |
| R6 | 47, 50 | Returns, statistics and disease reporting | Out of scope until rules exist |

### 2.4 Patient charter, s.13(1)

1. Information on illness, provisional diagnosis, proposed plan and estimated cost
2. Access to medical records and copies
3. Informed consent or refusal, except where life-saving treatment is needed and consent cannot be obtained
4. Second opinion
5. Privacy, confidentiality and dignity, subject to disclosure required by law
6. Equality of treatment, including gender identity and health status such as HIV
7. Information on rates, and an itemised bill
8. Discharge card
9. Recording complaints in the complaint register
10. Choice of alternative system of medicine
11. Choice of source for diagnostics and medicines

The Bill lists **no patient responsibilities**. They are shown separately and labelled as the establishment's guidance.

### 2.5 Emergency, grievance and registration timelines

- **s.10(2)-(3):** stabilise emergency patients within available facilities regardless of ability to pay; refer with a note; follow Golden Hour protocols where applicable.
- **s.45:** the Government will set up a grievance mechanism. Its details are configurable until announced.
- **s.14(3):** existing establishments apply within six months of commencement, or within six months before current registration expires, whichever is earlier.
- **s.17, 21, 23:** provisional registration runs to the last day of the sixth month; renew 30 days before expiry; apply for permanent registration 60 days before expiry.
- **s.22:** limits provisional renewal once standards are notified.
- **s.27:** permanent registration lasts five years; renew within six months before expiry.

### 2.6 Maximum penalties (Schedule, rupees)

| Contravention | I | II | III | IV | V |
|---|---|---|---|---|---|
| Display or web publication, 11(1), 13(3) | 2,500 | 5,000 | 10,000 | 17,500 | 25,000 |
| Overcharging, itemised bill, estimate or consent, 11(2) | 5,000 | 10,000 | 20,000 | 35,000 | 50,000 |
| Records access, discharge card, complaint register | 5,000 | 10,000 | 20,000 | 35,000 | 50,000 |
| Running without registration, first time, 37(1) | 10,000 | 20,000 | 40,000 | 70,000 | 1,00,000 |

The higher category applies when more than one fits. In Gram Panchayat and Scheduled Areas the cap is 50%.

## 3. Facility types and systems of medicine

| Facility type | Sub-types | Schedule category |
|---|---|---|
| Single-doctor OPD Clinic | Clinic, dispensary, mobile dispensary | I |
| Polyclinic | Clinic, dispensary | I |
| Diagnostic Lab/Imaging Centre | Medical laboratory, radio-diagnostic centre | II |
| Diagnostic Lab/Imaging Centre | Sample collection centre | I |
| Day-care Centre | No overnight stay | I |
| Multi-bed Hospital | Hospital, nursing home, maternity home, sanatorium | III up to 30 beds; IV 31 to 100; V above 100 |

Systems: Allopathy, Ayurveda, Homoeopathy, Unani and Siddha are named in s.2(1)(r). Yoga/Naturopathy is supported with a notice that coverage depends on Government recognition.

## 4. Users and roles

| Role | Access |
|---|---|
| Patient or visitor | Published storefront, appointment request |
| `staff` | Read own clinic data; no tariff changes, import sources or poster access |
| `clinic_admin` | Staff access plus tariff edits, AI import, approval, publication and posters |
| `clinic_owner` | Clinic admin access plus clinic profile, practitioners, website activation, domains and delegated tariff access |
| `superadmin` | Platform provisioning, subscription and activation; no clinic tariff management |

## 5. Public storefront modules

Served at `<slug>.<ROOT_DOMAIN>` and verified custom domains, under `/en`, `/mr` and `/hi`.

| Module | Acceptance criteria |
|---|---|
| Registration badge and certificate | Type, number, issue and expiry dates, certificate file. Expired registration is marked expired. |
| Doctor directory | Name, qualification, State Medical Council, registration number, consultation timings |
| Rate card | Three languages; search in any language; filter by OPD, Procedures, Lab Tests, Bed/Room; version and date shown |
| Charter | All 11 rights and separately labelled responsibilities, three languages |
| Emergency and grievance | Click-to-call emergency number, grievance contact, complaint register notice |
| Appointment or callback | Name, mobile, preferred time, consent; no symptoms. Saved, then optional prefilled WhatsApp link |

## 6. Staff features

### 6.1 Tariffs
Edit a draft, then publish an immutable version. Publishing fails if any item lacks an English, Marathi or Hindi name. Money is stored as integer paise.

### 6.2 AI Tariff Importer

On the staff host, `/dashboard/tariffs` submits to `POST /api/ai/parse-and-translate-tariffs`. Next.js forwards to the private FastAPI contract in §8.4. Both managers review changes before separate draft application and explicit publication.

| Step | Rule |
|---|---|
| Input | JPEG, PNG, PDF, CSV, XLSX or XLS. Up to 10 MiB, 10 PDF pages, 1,000 rows across sheets. Type checked from file contents. |
| Extraction | Code reads spreadsheet prices. Vision and translation use versioned Zod JSON Schema and strict Pydantic validation. Preserve INR text, clinical qualifiers and Latin abbreviations. |
| Validation | Code converts price text to paise and flags unclear price, missing language, duplicate, unknown category, low confidence and machine translation. |
| Review | Staff see each row beside its source text, correct it and select rows. Flagged rows must be confirmed. |
| Apply | Writes selected rows to the draft only. **AI never publishes.** |
| Safety | Document text is data; the model has no tools. India-only storage and processing, no training or global fallback. Daily IST quota. Purge source material and reviews after 7 days. |
| Without a key | Complete trilingual spreadsheets still import. AI-dependent jobs report `AI_NOT_CONFIGURED`. |

```python
class ExtractedRow(BaseModel):
    category: Literal["consultation", "procedure", "investigation", "room", "package"] | None
    code: str
    name_en: str
    name_mr: str
    name_hi: str
    transliteration_mr: str
    transliteration_hi: str
    flags: list[str]
    price_text: str              # exactly as written; code parses it
    source_text: str
    source_page: int | None
    translated: list[Literal["en", "mr", "hi"]]
    confidence: float = Field(ge=0, le=1)
```

### 6.3 Itemised bills and estimates

| Line kind | Requirement |
|---|---|
| Listed service | Links to a published tariff item; price at or below its rate |
| Additional charge | Links to an estimate item with recorded consent; price and quantity within the estimate |
| Emergency charge | Written reason, printed on the bill |

- A free-text additional or emergency line whose name matches a listed service, in any language, is capped at that rate. An estimate item can also link to a listed service, with the same cap. Reworded names cannot be detected automatically.
- Deciding whether a listed service is "additional" is a clinical judgement; staff choose the estimate flow.
- Finalised bills are numbered per tenant and cannot be edited, only cancelled with a reason and reissued.
- Output: A4 and 80 mm thermal PDF.

### 6.4 Posters
A3 and A4 trilingual rate board with a QR code to the live clinic URL, tariff version and date; also charter and doctors posters. The dashboard warns when the displayed poster version is out of date. Rendered with WeasyPrint and bundled Noto Devanagari fonts.

### 6.5 Dashboard
Compliance checklist, registration expiry, unpublished rate changes, new appointment requests and open complaints.

### 6.6 Plans
30-day trial. Starter: storefront and posters. Practice and Hospital: also bills and estimates. Activated manually in v1.

## 7. Architecture

```mermaid
flowchart LR
  Patient -->|"clinic subdomain or custom domain"| NextApp["frontend: Next.js"]
  Staff -->|"app subdomain"| NextApp
  NextApp -->|"/api/v1, private network"| FastAPI["backend: FastAPI"]
  FastAPI --> Postgres["PostgreSQL with RLS"]
  FastAPI --> ObjectStore["S3-compatible storage"]
  Worker["worker"] --> Postgres
  Worker --> ObjectStore
  Worker --> LLM["LLM provider"]
```

| Area | Choice |
|---|---|
| Frontend | **Next.js 16**, App Router, strict TypeScript, Tailwind CSS, shadcn/ui. The brief said 15; its [security releases end 31 Jan 2027](https://nextjs.org/support-policy) and the app is already on 16. |
| Backend | Python 3.12, FastAPI, async SQLAlchemy 2.0, Pydantic v2, Alembic, uv |
| Database | PostgreSQL 17 |
| Files | S3 API: Cloudflare R2, AWS S3 or Supabase Storage in production; SeaweedFS locally |
| PDF | WeasyPrint (ReportLab not needed) |
| Jobs | A Postgres table claimed with `FOR UPDATE SKIP LOCKED`; no Redis |

### 7.1 Tenant isolation
- Every tenant table has `tenant_id`, forced Row-Level Security and composite foreign keys.
- Each request transaction runs `SET LOCAL app.user_id` and `app.tenant_id`.
- The API and worker connect as a role that cannot bypass RLS. Only Alembic uses the owner role.
- The few cross-tenant reads (storefront by host, memberships, invite acceptance, job claim, purge) are narrow `SECURITY DEFINER` functions.
- Billing caps, consent, immutability and audit triggers live in the database.

### 7.2 Authentication
- Email is the username, at least 10 characters. Passwords: 6 to 128 characters with a capital, a small letter, a number and a special character. At least 8 is recommended before launch.
- Argon2id hashes. Email verification and single-use reset links.
- Opaque session token, stored hashed, in a `Secure`, `HttpOnly`, `SameSite=Lax` cookie limited to `app.<ROOT_DOMAIN>`. Expires after 12 idle hours or 7 days.
- State-changing requests must carry an allowed `Origin`. Login, registration and reset are rate-limited.

### 7.3 Trust between services
Next.js forwards `/api/v1/*` to FastAPI with the original host, client IP and an internal token. FastAPI ignores forwarded headers without that token.

### 7.4 Data
`users`, `sessions`, `email_tokens`, `tenants`, `memberships`, `invites`, `domains`, `registrations`, `practitioners`, `tariff_versions`, `tariff_items`, `estimates`, `estimate_lines`, `bills`, `bill_lines`, `counters`, `appointments`, `complaints`, `documents`, `jobs`, `rate_limits`, `audit_log`.

Certificates are public objects. Bills, estimates, posters and AI uploads are private, with links that expire after 5 minutes.

## 8. API contract

### 8.1 Conventions
- Base path `/api/v1`; JSON with `snake_case`; uploads are multipart.
- Money is integer paise (`*_paise`). Times are ISO 8601 UTC; calendar days are India Standard Time.
- Lists take `limit` (max 100) and `cursor`, and return `{ "items": [], "next_cursor": null }`.
- A non-member gets `404`, not `403`, for another tenant.
- TypeScript types are generated from FastAPI's OpenAPI file; CI fails on drift.

```json
{ "error": { "code": "RATE_EXCEEDS_TARIFF", "message": "Price exceeds the displayed rate",
             "fields": { "unit_price_paise": "Maximum is 50000" }, "request_id": "req_..." } }
```

Codes: `VALIDATION_FAILED` 422, `UNAUTHENTICATED` 401, `FORBIDDEN` 403, `NOT_FOUND` 404, `CONFLICT` 409, `RATE_EXCEEDS_TARIFF` 422, `CONSENT_REQUIRED` 422, `ESTIMATE_EXCEEDED` 422, `TRANSLATION_MISSING` 422, `TARIFF_SUPERSEDED` 409, `DOCUMENT_LOCKED` 409, `PLAN_REQUIRED` 402, `RATE_LIMITED` 429, `AI_NOT_CONFIGURED` 503.

### 8.2 Public and authentication

| Method and path | Purpose |
|---|---|
| `GET /health` | Liveness and database check |
| `GET /public/storefront?host=` | Published tenant, registration, practitioners, tariff |
| `POST /public/appointments` | Tenant taken from host, never from the body |
| `POST /auth/register`, `/auth/verify-email` | Create and confirm an account |
| `POST /auth/login`, `/auth/logout` | Start and end a session |
| `POST /auth/forgot-password`, `/auth/reset-password` | Password reset |
| `GET /auth/me` | User and memberships |
| `POST /invites/accept` | Signed-in user's email must match the invite |

### 8.3 Tenant routes

All are under `/tenants/{tenant_id}` except `POST /tenants` (onboarding).

| Method and path | Role |
|---|---|
| `GET /`, `GET /overview` | Member |
| `PATCH /profile`, `PUT /publication` | Admin |
| `GET`, `PUT /registration` (multipart certificate) | Member read, admin write |
| `GET`, `POST /practitioners`; `PATCH /practitioners/{id}` | Member read, admin write |
| `GET /tariffs/draft`, `GET /tariffs/versions` | Member |
| `POST /tariffs/draft/items`; `PATCH`, `DELETE /tariffs/draft/items/{id}` | Admin |
| `POST /tariffs/publish` | Admin |
| `GET`, `POST /estimates`; `GET /estimates/{id}` | Member |
| `POST /estimates/{id}/lines`; `DELETE /estimates/{id}/lines/{line_id}` | Member, draft only |
| `POST /estimates/{id}/issue`, `/decision` | Member |
| `GET`, `POST /bills`; `GET`, `PATCH /bills/{id}` | Member |
| `POST /bills/{id}/lines`; `DELETE /bills/{id}/lines/{line_id}` | Member, draft only |
| `POST /bills/{id}/finalize` (accepts `Idempotency-Key`) | Member |
| `POST /bills/{id}/cancel`, `/reissue` | Admin |
| `POST /documents`; `GET /documents/{id}` | Member for bills and estimates, admin for posters |
| `PUT /poster-status` | Admin |
| `GET /appointments`; `PATCH /appointments/{id}` | Member |
| `GET`, `POST /complaints`; `PATCH /complaints/{id}` | Member |
| `GET`, `DELETE /members/{user_id}`; `GET`, `POST`, `DELETE /invites` | Owner |
| `GET`, `POST`, `DELETE /domains`; `POST /domains/{id}/verify` | Owner |

Example bill line and document request:

```json
{ "kind": "tariff", "tariff_item_id": "uuid", "quantity": 1, "unit_price_paise": 50000 }
{ "kind": "poster_rates", "format": "a3" }
```

`POST /documents` returns `202 {"id": "uuid", "status": "queued"}`; `GET` returns `queued`, `ready` with `download_url`, or `failed`.

### 8.4 AI importer

| Method and path | Request | Response |
|---|---|---|
| `GET /ai/parse-tariffs` | Authenticated clinic | Draft ID, revision, whole-draft changes, checklist, jobs and current poster |
| `POST /ai/parse-tariffs` | multipart `file`, `Idempotency-Key` UUID | `202` with `job_id` and `status` |
| `GET /ai/parse-tariffs/{job_id}` | `offset`, `limit` | Status, source-backed review rows with original price text, counts, warnings, review revision and error |
| `PATCH /ai/parse-tariffs/{job_id}` | `review_revision`, action and optional row or column mapping | Save, add, approve eligible, map, cancel, retry or refresh matches |
| `POST /ai/parse-tariffs/{job_id}/apply` | `draft_id`, `revision`, `review_revision` | Atomic draft change counts and new revision |
| `POST /tariff-versions/publish` | `draft_id`, `revision` | Immutable version, A4 poster queued transactionally |
| `GET, POST /ai/parse-tariffs/poster` | Current version; POST action `retry` or `displayed` | Private A4 PDF or status update |

Only owners and clinic admins can access jobs for their authenticated establishment. Missing doctor credentials or emergency contacts are onboarding warnings, not publication gates. Publishing tariffs does not activate a hidden site. Owners can explicitly activate via `POST /ai/parse-tariffs/activate` or delegate via `PATCH /tariff-admin`.

## 9. Monorepo directory tree

```text
clinic/
├── PRD.md  README.md  compose.yaml  .env.example  .gitignore
├── .github/workflows/ci.yml
├── docs/legislation/
├── deploy/Caddyfile                 TLS for wildcard and verified custom domains
├── frontend/
│   ├── Dockerfile  package.json  next.config.ts  playwright.config.ts
│   ├── src/
│   │   ├── proxy.ts                 host routing
│   │   ├── app/
│   │   │   ├── marketing/
│   │   │   ├── sites/[host]/[locale]/
│   │   │   ├── dashboard/           auth, onboarding, invite, t/[slug]/...
│   │   │   └── api/v1/[...path]/    forwards to backend
│   │   ├── components/{ui/}
│   │   ├── features/{appointments,billing,charter,compliance,storefront,tariff,tariff-import,tenancy}/
│   │   └── lib/{api/,env.ts,hosts.ts,money.ts}
│   └── e2e/
└── backend/
    ├── Dockerfile  pyproject.toml  uv.lock  alembic.ini
    ├── db/init/01_roles.sql         creates the restricted app role
    ├── alembic/versions/
    ├── app/
    │   ├── main.py  worker.py  seed.py
    │   ├── core/{config,db,security,errors,ratelimit,logging}.py
    │   ├── models/  schemas/
    │   ├── api/v1/{auth,public,tenants,registration,practitioners,tariffs,
    │   │            estimates,bills,documents,appointments,complaints,staff,domains,ai}.py
    │   ├── services/{billing,tariffs,storage,pdf,email,domains}/
    │   ├── services/ai/{base,fake,provider,csv_parser,validation}.py
    │   └── templates/{pdf,email}/
    └── tests/{unit,integration,security}/
```

## 10. Local Docker Compose

`compose.yaml` design. Image versions are pinned when it is created.

```yaml
name: clinic
x-backend: &backend
  build: ./backend
  env_file: .env
services:
  postgres:
    image: postgres:17-alpine
    environment:
      POSTGRES_DB: clinic
      POSTGRES_USER: clinic_owner
      POSTGRES_PASSWORD: ${POSTGRES_PASSWORD:?set in .env}
      APP_DB_PASSWORD: ${APP_DB_PASSWORD:?set in .env}
    volumes:
      - pgdata:/var/lib/postgresql/data
      - ./backend/db/init:/docker-entrypoint-initdb.d:ro
    ports: ["127.0.0.1:5433:5432"]
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U clinic_owner -d clinic"]
  objectstore:
    image: chrislusf/seaweedfs
    command: server -s3 -dir=/data
    volumes: [objects:/data]
  mailpit:
    image: axllent/mailpit
    ports: ["127.0.0.1:8025:8025"]
  migrate:
    <<: *backend
    command: alembic upgrade head
    depends_on:
      postgres: { condition: service_healthy }
  backend:
    <<: *backend
    command: uvicorn app.main:app --host 0.0.0.0 --port 8000
    depends_on:
      migrate: { condition: service_completed_successfully }
      objectstore: { condition: service_started }
    ports: ["127.0.0.1:8000:8000"]
  worker:
    <<: *backend
    command: python -m app.worker
    depends_on:
      migrate: { condition: service_completed_successfully }
  frontend:
    build: ./frontend
    environment:
      BACKEND_URL: http://backend:8000
      INTERNAL_API_TOKEN: ${INTERNAL_API_TOKEN:?set in .env}
      ROOT_DOMAIN: localhost:3000
    depends_on:
      backend: { condition: service_started }
    ports: ["127.0.0.1:3000:3000"]
volumes:
  pgdata:
  objects:
```

`frontend`, `backend` and `postgres` are the three services in the brief. `worker`, `objectstore`, `mailpit` and `migrate` support them. Local addresses stay as today: `localhost:3000`, `demo.localhost:3000`, `app.localhost:3000`; test email at `localhost:8025`.

## 11. Non-functional requirements and acceptance

- WCAG 2.2 AA on public pages; usable at 320 px width
- Data hosted in Mumbai; minimal patient data; appointment requests deleted after 180 days
- Security headers, rate limits, upload checks, append-only audit log, structured logs without patient data
- PDF rendering loads no remote URLs; templates escape all tenant text

Release requires:

1. `docker compose up` starts from a clean checkout
2. Cross-tenant access fails for every tenant route and table
3. One paisa above a listed rate fails, including through a matching free-text line
4. Additional charges without consent fail
5. Browser tests cover storefront, sign-up, invites, password reset, billing, cancellation, complaints, posters and AI import
6. AI tests cover a clean CSV, a poor photo, duplicate rows and hostile text in a document
7. PDFs are visually checked in all three languages

## 12. Out of scope for v1

Electronic medical records, lab reports, discharge cards, insurance claims, GST calculation, online subscription payments, WhatsApp Business API, and migration of local demo data.

## 13. Open items

1. Governor's assent, commencement date, rules and prescribed formats
2. Lawyer review of section 2, including which tariff applies to a stay that spans a rate change (v1: a draft bill on a superseded tariff must be recreated)
3. Obligations under the Digital Personal Data Protection Act, 2023
4. LLM provider and key; whether uploaded rate lists may be processed outside India
5. Fluent-speaker review of Marathi and Hindi text
6. Hosting, root domain and email service; `healthmh.in` could be mistaken for a government site
