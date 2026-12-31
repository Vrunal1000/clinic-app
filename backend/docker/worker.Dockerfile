FROM node:24-bookworm-slim AS fonts
WORKDIR /fonts
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit

FROM python:3.13-slim-bookworm AS runtime
COPY --from=ghcr.io/astral-sh/uv:0.9.18 /uv /usr/local/bin/uv
RUN apt-get update && apt-get install -y --no-install-recommends \
    libpango-1.0-0 libpangoft2-1.0-0 libharfbuzz-subset0 libjpeg62-turbo \
    libopenjp2-7 libffi8 libfontconfig1 && rm -rf /var/lib/apt/lists/*
WORKDIR /clinic/backend
ENV UV_COMPILE_BYTECODE=1 PYTHONDONTWRITEBYTECODE=1 PATH="/clinic/backend/.venv/bin:$PATH"
COPY backend/pyproject.toml backend/uv.lock ./
RUN uv sync --locked --no-dev --no-install-project
COPY backend/app ./app
COPY shared/tariff-extraction.v1.json ../shared/
COPY --from=fonts /fonts/node_modules/@fontsource-variable/noto-sans-devanagari/files/noto-sans-devanagari-*-wght-normal.woff2 ./app/templates/pdf/fonts/
ENV XDG_CACHE_HOME=/tmp/cache

FROM runtime AS poster-tests
RUN uv sync --locked --no-install-project
COPY backend/tests/test_poster.py backend/tests/test_patient_pdf.py ./tests/
USER 65534:65534
RUN python -m pytest -q tests/test_poster.py tests/test_patient_pdf.py -p no:cacheprovider

FROM runtime AS worker
USER 65534:65534
CMD ["python", "-m", "app.worker"]
