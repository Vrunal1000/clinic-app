# Clinic compliance and patient portal

Trilingual public websites, rate-capped billing and reception posters for clinics, labs and hospitals in Maharashtra. See [PRD.md](PRD.md) for scope and legal basis.

## Run locally

Needs Node 24, Docker, and Edge (Windows) or Chrome for PDFs.

```sh
npm install
npx supabase start --exclude edge-runtime,logflare,vector,realtime,imgproxy,supavisor
npx supabase db reset
```

Copy `.env.example` to `.env.local`, fill it from `npx supabase status -o env`, then run `npm run dev`.

| Address | What it is |
|---|---|
| http://localhost:3000 | Marketing page |
| http://demo.localhost:3000 | Demo clinic website |
| http://app.localhost:3000 | Staff dashboard: `owner@demo.test` or `desk@demo.test`, password `demo-password-123` |
| http://127.0.0.1:54324 | Emails sent locally |

## Checks

`npm run typecheck`, `npm run lint`, `npm test`, `npm run test:db`. For browser tests, reset the database, run `npm run build`, then `npm run test:e2e`.

## Deploy

1. Create a Supabase project in Mumbai. Run `npx supabase link` and `npx supabase db push`. **Never use `--include-seed`**: the seed has a known password.
2. In Supabase Auth, turn on email confirmation, set a 6-character minimum password requiring lowercase, uppercase, digits and symbols, set the site URL to `https://app.<root>`, allow `https://app.<root>/**`, and configure your own SMTP server.
3. Create a Vercel project with `<root>`, `www.<root>` and `*.<root>` attached. The wildcard needs Vercel nameservers.
4. Set the variables from `.env.example`. Use the bare domain, without a port, for `NEXT_PUBLIC_ROOT_DOMAIN`.
5. For PDFs, set `CHROMIUM_CDP_URL` to a hosted browser, because Vercel has no Chrome. Patient names pass through it, so choose a provider accordingly. On your own server, set `CHROMIUM_PATH` instead. Without either, staff can still use "Open to print".
6. For automatic custom domains, set `VERCEL_API_TOKEN`, `VERCEL_PROJECT_ID` and, for teams, `VERCEL_TEAM_ID`.
7. Check `https://<root>/api/health`.

If you host somewhere other than Vercel, your proxy must overwrite `X-Forwarded-For`; appointment rate limits rely on it.

## Change a plan

Trials last 30 days. Plans are set by an operator in the Supabase SQL editor:

```sql
update public.tenants set plan = 'practice', plan_expires_at = now() + interval '1 year' where slug = 'clinic-slug';
```

`starter` has no billing or estimates. `practice` and `hospital` include both.

## Before launch

- Recheck assent, commencement and the rules. Bill and rate-list formats may need to change.
- Have a lawyer review PRD section 2 and a fluent speaker review the Marathi and Hindi text.
- Publish a privacy notice and patient-data retention policy. Bills, estimates and complaints are kept indefinitely; appointment requests are deleted after 180 days.
