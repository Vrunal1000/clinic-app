# Aarogya · standalone clinic frontend

Independent Next.js 16 App Router application. Use Node 24, npm 11 and the separate FastAPI/PostgreSQL stack. The original Supabase application is not involved. All fonts, icons and the clinic illustration are served locally.

## Run the demo

Set up the database and API environment per `../backend/README.md`, including a local `DEMO_PASSWORD` for the seed. Start from the repository root:

```sh
docker compose up -d --wait
cd backend
uv sync --locked
uv run alembic upgrade head
uv run python -m scripts.seed_demo
uv run uvicorn app.main:app --reload
```

In another terminal, from the repository root:

```sh
cd frontend
npm ci
npm run dev
```

Defaults are in `.env.example`. Copy to `.env.local` only to override them. `NEXT_PUBLIC_API_URL` is the server origin (`http://127.0.0.1:8000`), **without** `/api/v1`. `ROOT_DOMAIN` is a bare domain (`localhost`), without a scheme or port. Match it to FastAPI. Never put passwords or JWTs in public variables. Run the original app on port 3001 with `npm run dev -- --port 3001` in the repository root if needed.

- [English](http://dr-deshmukh.localhost:3000/en) · [मराठी](http://dr-deshmukh.localhost:3000/mr) · [हिन्दी](http://dr-deshmukh.localhost:3000/hi). Existing `/?lang=mr` links still work; explicit locale paths take precedence.
- [Verified alias](http://deshmukh.example.test:3000/): for manual browsing map `127.0.0.1 deshmukh.example.test` in your hosts file. The Playwright configuration maps it only inside its browser. The alias must also be verified in the demo database.
- [Staff login](http://app.localhost:3000/login): `owner@deshmukh.test` and the password supplied when seeding. [Dashboard](http://app.localhost:3000/dashboard) checks `/auth/me` on each request.
- [Platform home](http://localhost:3000/). Use `localhost`, not `127.0.0.1`, for the browser host.

## Contract and checks

With FastAPI running locally, `npm run api:generate` replaces `lib/generated.ts` from `/openapi.json`. Keep the generated file with the corresponding API change. `npm run api:check` checks for drift without writing. After regeneration:

```sh
npm run lint
npm run typecheck
npm test
npm run build
```

The unit suite runs without FastAPI. For the integration suite, leave the seeded API running, stop any frontend on 3000, and set `DEMO_PASSWORD` in the **test process environment** to match the seed. `npm run test:e2e` starts and stops its own development server. It checks both public hosts, search and language switching, mobile width, axe accessibility, wrong-host routing, login, host-only cookies and sign-out. The default browser is Edge on Windows and Playwright Chromium elsewhere (`npx playwright install chromium` if needed). Set `E2E_CHANNEL=chrome` to use installed Chrome.

## Boundaries

`proxy.ts` allows staff pages only on `app.<ROOT_DOMAIN>` and blocks public access to `/site/*`. A bounded slug lookup verifies publication before rendering; the page resolves the original host again and rejects a changed slug. Neither response is cached. Unknown clinics return 404; outages return 503. If the full resolver fails after the slug check, the browser is redirected to a 503 response.

Staff forms post to same-origin route handlers; only the Next server contacts FastAPI. The short-lived session cookie is HttpOnly, SameSite=Lax and has no Domain attribute. Production requires HTTPS and a Secure `__Host-` cookie. Terminate TLS at a trusted proxy that preserves the external Host header and standard port, route verified domains and wildcard DNS, and do not cache staff or clinic HTML across requests.

Synthetic `DEMO-` registration or council IDs trigger the demo label. Demo details are illustrative. Before public use, review the Marathi and Hindi with fluent speakers, confirm legal copy and real contact details, and complete the deployment and privacy checks in the stack plan.
