# Clinic posters implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Deliver the private posters in [the approved design](../specs/2026-12-31-clinic-pdfs-design.md).

**Architecture:** Use an independent on-demand queue because existing tariff jobs
require a published version. Keep the current public A4 pipeline unchanged. Verify
document freshness against the clinic data before releasing private output.

**Tech Stack:** FastAPI, PostgreSQL, Alembic, WeasyPrint, Jinja, pytest.

## Global constraints

No patient content, user-provided HTML, public links, external render resources or
new runtime dependencies. Use the current owner/admin role and tenant boundary.

### 1. Offline rendering (PRD §6.4)

- [x] Add failing tests in `backend/tests/test_poster.py` for both paper sizes,
  roster details, current rates, embedded fonts and draft notice on every rights page.
- [x] Extend `backend/app/services/poster.py` and `backend/app/templates/pdf/` with
  `render_document(kind, paper, source, url) -> bytes`. Use fixed templates,
  approved paper values and a local copy of the existing rights summary.
- [x] Run `docker build --target poster-tests -f backend/docker/worker.Dockerfile .`.

### 2. Queue and delivery (PRD §§7.1, 8.3)

- [x] Write failing lifecycle tests in `backend/tests/test_documents.py`; use
  `uv run pytest -q tests/test_documents.py` in `backend`.
- [x] Add `008` migration with forced RLS, source matching and lease guards.
  Bound active work to one request per clinic, poster kind and size.
- [x] Connect `backend/app/worker.py` and private storage to the renderer. Use
  independent, lease-specific object names and clean up abandoned output.
- [x] Add authenticated create/status/download in `backend/app/api/v1/`, using
  `poster_rates`, `poster_doctors`, `poster_rights` and `a3`/`a4`. Verify
  tenant, freshness and five-minute download expiry. Regenerate frontend types.
- [x] Run regression tests, formatter, lint and independent review. Document
  request examples and deployment requirements in `backend/README.md`.
