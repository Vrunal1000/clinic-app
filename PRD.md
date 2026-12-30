# PRD: Clinic compliance and patient portal for Maharashtra

Multi-tenant SaaS that gives each clinic, lab and hospital a trilingual public website and the staff tools to keep displayed rates, bills and registration details consistent with the Maharashtra Clinical Establishments (Registration and Regulation) Bill, 2026.

## 1. Legal basis and status

| Item | Position |
|---|---|
| Authoritative text | L.A. Bill No. LI of 2026, as amended by the Joint Committee and passed by the Assembly (16 Dec 2026) and Council (17 Dec 2026): `docs/legislation/Bill51of2026MH-as-passed.pdf` |
| Superseded text | Bill as introduced in July 2026: `docs/legislation/Bill51of2026MH.pdf`. Kept for reference only. |
| In force? | Not confirmed as of 28 Dec 2026. Commencement is by notification and may be phased by category and system of medicine (s.1(2)). |
| Rules | None found. Rate-list form, bill form and charter display are "as may be prescribed", so templates must be configurable. |

Product copy must not say that the law is in force, or that a tenant is "certified" or "guaranteed" compliant. This document is not legal advice; a lawyer must review section 2 before launch.

## 2. Obligations extracted from the Bill

"Statutory" means the Bill requires it. "Product" means we add it by choice.

### 2.1 Public display

| ID | Clause | Obligation | Where required | Feature |
|---|---|---|---|---|
| D1 | 11(1)(a) | Display provisional or permanent registration certificate | Premises | Certificate viewer and badge (online copy: product) |
| D2 | 11(1)(b) | Display rates for principal services, facilities, procedures and investigations in Marathi, Hindi and English | Premises | Wall chart |
| D3 | 11(1)(b) | Publish the same rates on the website | Website | Public rate card |
| D4 | 11(1)(c) | Display names, qualifications and registration numbers of practising medical practitioners | Premises | Doctor directory (online copy: product) |
| D5 | 13(3) | Display patients' rights in the three languages | Premises | Charter poster and page (online copy: product) |

### 2.2 Billing

| ID | Clause | Obligation | Feature |
|---|---|---|---|
| B1 | 11(2) | Do not charge more than displayed rates | Database-enforced cap against the published tariff |
| B2 | 11(2) | Itemised bill to every patient | Bill generator |
| B3 | 11(2) | Detailed break-up on demand | Break-up on every bill |
| B4 | 11(2) proviso | Written estimate and patient consent before additional charges, except in an emergency | Linked estimate, consent record, emergency flag with reason |

### 2.3 Records and reporting

| ID | Clause | Obligation | v1 |
|---|---|---|---|
| R1 | 10(1)(c) | Maintain records and reporting as prescribed | Bills, estimates, consents, tariff history and audit log only |
| R2 | 13(1)(b) | Patient access to medical records and copies | Outside v1; no clinical records are stored |
| R3 | 13(1)(h) | Discharge card | Outside v1 |
| R4 | 13(1)(i) | Complaint register | Included |
| R5 | 47 | Returns and statistics, without patient identity unless law requires | Outside v1, awaiting rules |
| R6 | 50 | Report diseases and health events under surveillance | Outside v1, awaiting rules |

### 2.4 Patient charter (s.13(1))

1. Information on illness, provisional diagnosis, proposed plan and estimated cost
2. Access to medical records and copies
3. Informed consent or refusal, except where life-saving treatment is needed and consent cannot be obtained
4. Second opinion
5. Privacy, confidentiality and dignity, subject to disclosure required by law
6. Equality of treatment, including on gender identity and health status such as HIV
7. Information on rates, and an itemised bill
8. Discharge card
9. Recording complaints in the complaint register
10. Choice of alternative system of medicine
11. Choice of source for diagnostics and medicines

The Bill lists no patient responsibilities. That section is shown separately and labelled as the establishment's guidance.

### 2.5 Emergency care, grievance and registration

- **s.10(2)-(3):** stabilise emergency patients within available facilities, regardless of ability to pay, then refer with a note. The public emergency contact block is a product feature.
- **s.45:** the Government will set up a grievance mechanism. Its contact details are configurable until announced.
- **s.14-17, 21-23:** existing establishments apply within six months of commencement, or within six months before current registration expires, whichever is earlier. Provisional registration runs to the last day of the sixth month. Renewal is due 30 days before expiry; permanent application is due 60 days before expiry.
- **s.27:** permanent registration lasts five years, with renewal within six months before expiry.
- **s.19:** ownership, name or management changes must be reported. Category or location changes need a fresh application.

### 2.6 Maximum penalties for relevant minor deficiencies (Schedule, in rupees)

| Contravention | I | II | III | IV | V |
|---|---|---|---|---|---|
| Display or website publication, 11(1), 13(3) | 2,500 | 5,000 | 10,000 | 17,500 | 25,000 |
| Overcharging, bill, estimate or consent, 11(2) | 5,000 | 10,000 | 20,000 | 35,000 | 50,000 |
| Records access, discharge card, complaint register | 5,000 | 10,000 | 20,000 | 35,000 | 50,000 |

The higher category applies when more than one fits. In Gram Panchayat and Scheduled Areas, the cap is 50% of these amounts.

## 3. Facilities and systems of medicine

| Facility type | Sub-types | Schedule category |
|---|---|---|
| Single-doctor OPD clinic | Dispensary, mobile dispensary | I |
| Polyclinic | Out-patient only | I |
| Diagnostic lab or imaging centre | Medical laboratory, radio-diagnostic centre | II |
| Diagnostic lab or imaging centre | Sample collection centre | I |
| Day-care centre | No overnight stay | I |
| Multi-bed hospital | Hospital, nursing home, maternity home, sanatorium | III up to 30 beds; IV 31-100; V above 100 |

Systems: Allopathy, Ayurveda, Homoeopathy, Unani and Siddha are named in s.2(1)(r). Yoga/Naturopathy is supported, with a notice that coverage depends on recognition by the State or Central Government.

## 4. Users and roles

| Role | Access |
|---|---|
| Patient or visitor | Published storefront, appointment request |
| Receptionist | Appointments, bills, estimates, complaints |
| Doctor | Receptionist access plus own schedule |
| Admin | All tenant content, tariff publishing, staff |
| Owner | Admin access plus domains, plan and ownership |

## 5. Multi-tenancy

- `<slug>.<ROOT_DOMAIN>` for every tenant, plus verified custom domains. `healthmh.in` is an example until registered.
- Staff use only `app.<ROOT_DOMAIN>`; clinic domains never carry staff sessions.
- Every tenant table has `tenant_id` and forced Row-Level Security.
- Anonymous visitors read published data only. Bills, patients, complaints and appointments are never public.

## 6. Public modules

| Module | Acceptance criteria |
|---|---|
| Registration | Shows type, number, validity and certificate. Expired certificates are never shown as valid. |
| Doctors | Name, qualification, council, registration number and schedule. |
| Rate card | English, Marathi and Hindi; search in any language; filter by OPD, procedures, lab tests, bed/room. Shows version and effective date. |
| Charter | All 11 rights in three languages; responsibilities labelled separately. |
| Contacts | Emergency numbers, grievance contact and government mechanism when known. |
| Appointment widget | Name, phone, preferred time and consent. No symptoms requested. Opens a prefilled WhatsApp message; the request is saved even if WhatsApp is not used. |

## 7. Operational modules

**Tariff.** Drafts publish as immutable versions. Publishing fails if any item lacks a name in one of the languages.

**Bills and estimates.** Amounts are integer paise. A normal line cannot exceed its published rate. An additional charge requires an estimate with recorded consent, or an emergency reason. Finalised bills cannot be edited, only cancelled and reissued. Output: A4 and 80 mm thermal PDF.

**Wall chart.** A3 and A4 trilingual PDF with QR code, tariff version and date. The dashboard flags when the printed version is out of date.

**Compliance overview.** Missing items, expiry reminders, unpublished tariff changes and open complaints.

## 8. Commercial context

Agencies already sell one-off sites with trilingual rates, council numbers, the charter and WhatsApp booking (for example, [Imborn Digital's video](https://www.youtube.com/shorts/1pwJO7fT9J0)). Those features are our baseline. The monthly value is capped billing, consent records, synchronised posters and reminders.

Plans: Starter (website and posters), Practice and Hospital (add bills and estimates). Practice and Hospital differ only in price in v1. Plans are activated manually.

## 9. Technical design

Next.js App Router, strict TypeScript, Tailwind CSS, shadcn/ui, a typed translation dictionary, Zod, Supabase (Postgres, Auth, Storage), Chromium PDF rendering with bundled Devanagari fonts, Vitest, pgTAP and Playwright.

```text
docs/legislation/                  Bill versions
src/proxy.ts                       host routing
src/app/marketing/                 product page
src/app/sites/[host]/[locale]/     storefront
src/app/dashboard/t/[slug]/        staff app
src/app/dashboard/print/           bill, estimate, posters
src/app/dashboard/pdf/             PDF downloads
src/app/api/                       health, cron
src/features/                      domain modules and translations
src/lib/                           supabase, pdf, domains, env
supabase/{migrations,tests}/       schema, RLS and database tests
e2e/
```

## 10. Non-functional requirements

- WCAG 2.2 AA on public pages; usable on low-cost phones
- Data hosted in Mumbai; minimal patient data; configurable retention for appointments
- Security headers, rate limits, spam protection and an append-only audit log
- Tests must prove that cross-tenant access and over-tariff bills are rejected

## 11. Outside v1

Electronic medical records, lab reports, discharge cards, insurance claims, GST calculation, online subscription payments and WhatsApp Business API.

## 12. Open items

1. Governor's assent, commencement date and rules
2. Lawyer review of section 2
3. Fluent-speaker review of Marathi and Hindi text
4. Root domain; `healthmh.in` could be mistaken for a government site
