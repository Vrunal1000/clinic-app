"""Run with python -m app.worker. No transaction spans parsing, S3 or inference."""

import asyncio
import base64
import json
import logging
import os
import subprocess
import sys
import tempfile
import time
from datetime import datetime
from pathlib import Path
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import create_async_engine

from app.core.config import settings
from app.schemas.tariff_import import ExtractedRow
from app.services import documents, storage
from app.services.certificate_preview import content_type

log = logging.getLogger("tariff.worker")


def parse(data: bytes, mapping: dict | None, source_key: str):
    env = {
        k: v
        for k, v in os.environ.items()
        if k.upper() in {"PATH", "SYSTEMROOT", "TEMP", "TMP", "LANG", "WINDIR"}
    }
    env["PYTHONPATH"] = str(Path(__file__).resolve().parents[1])
    if settings.tariff_ai_enabled and settings.tariff_ai_india_verified:
        env.update(
            TARIFF_AI_INDIA_VERIFIED="true",
            TARIFF_AI_PROJECT=settings.tariff_ai_project,
            TARIFF_AI_TOKEN=settings.tariff_ai_token.get_secret_value(),
            TARIFF_AI_APPROVED_GLOSSARY=settings.tariff_ai_approved_glossary,
        )
    with tempfile.TemporaryDirectory() as sandbox:
        output = subprocess.run(
            [sys.executable, "-P", "-m", "app.extract_task"],
            cwd=sandbox,
            env=env,
            input=json.dumps(mapping).encode() + b"\n" + data,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            timeout=250,
            check=True,
        )
    result = json.loads(output.stdout)
    if error := result.get("error"):
        if error == "MAPPING_REQUIRED":
            return "mapping", error, {"sheet": result["sheet"], "columns": result["headers"]}
        status = "retry" if error in {"AI_TIMEOUT", "AI_UNAVAILABLE"} else "failed"
        if error != "AI_NOT_CONFIGURED":
            if result.get("page"):
                error += f" (page {result['page']})"
            elif result.get("chunk"):
                error += f" (batch {result['chunk']})"
        return status, error, None
    rows = [ExtractedRow.model_validate(row).model_dump(mode="json") for row in result["rows"]]
    if not 1 <= len(rows) <= 1000:
        return "failed", "INVALID_ROW_COUNT", None
    for n, page in enumerate(result["pages"], 1):
        storage.put(
            f"{source_key}.page-{n}.jpg", base64.b64decode(page, validate=True), "image/jpeg"
        )
    return "review", None, rows


def clinic_url(clinic):
    if not clinic["is_published"]:
        return None
    return documents.qr_template().format(slug=clinic["slug"])


def perform(kind, job):
    if kind == "import":
        key = f"imports/{job['tenant']}/{job['id']}"
        return parse(storage.get(key), job["mapping"], key)
    from app.services.poster import render_document, render_poster

    if kind == "document":
        source = job["source"]
        if job["kind"] == "poster_rates" and job["qr_config"] != documents.qr_template():
            raise ValueError("Worker and API public domains differ")
        data = render_document(job["kind"], job["paper"], source, clinic_url(source["clinic"]))
        if len(data) > documents.MAX_POSTER or content_type(data) != "application/pdf":
            raise ValueError("Invalid poster output")
        key = documents.poster_key(UUID(job["tenant"]), UUID(job["id"]), UUID(job["lease"]))
        storage.put(key, data, "application/pdf")
        return "ready", None, None

    clinic = job["clinic"]
    data = render_poster(
        clinic,
        job["rates"],
        job["version"],
        datetime.fromisoformat(job["published_at"]),
        clinic_url(clinic),
    )
    key = f"posters/{job['tenant']}/{job['version']}/{job['lease']}.pdf"
    storage.put(key, data, "application/pdf")
    return "ready", None, {"key": key}


async def run_once(engine, kind):
    async with engine.begin() as db:
        if kind == "document":
            job = await db.scalar(text("SELECT clinic.claim_document()"))
        else:
            job = await db.scalar(text("SELECT clinic.claim_job(:kind)"), {"kind": kind})
    if not job:
        return False
    started = time.monotonic()
    try:
        status, error, data = await asyncio.to_thread(perform, kind, job)
    except (TimeoutError, subprocess.TimeoutExpired):
        status, error, data = "retry", "TIMEOUT", None
    except Exception as exc:
        log.warning("job=%s kind=%s cause=%s", job["id"], kind, type(exc).__name__)
        status, error, data = "retry", "PROCESSING_FAILED", None
    async with engine.begin() as db:
        params = {"id": job["id"], "lease": job["lease"]}
        if kind == "document":
            saved = await db.scalar(
                text("SELECT clinic.finish_document(:id,:lease,:success)"),
                {**params, "success": status == "ready"},
            )
        else:
            saved = await db.scalar(
                text("SELECT clinic.finish_job(:id,:lease,:status,:err,CAST(:data AS jsonb))"),
                {**params, "status": status, "err": error, "data": json.dumps(data)},
            )
    log.info(
        "job=%s kind=%s status=%s accepted=%s seconds=%.2f",
        job["id"],
        kind,
        status,
        saved,
        time.monotonic() - started,
    )
    return True


async def cleanup(engine):
    async with engine.begin() as db:
        await db.execute(text("SELECT clinic.expire_imports()"))
    await asyncio.to_thread(storage.purge)


async def serve(engine, kind):
    while True:
        try:
            if kind == "purge":
                await cleanup(engine)
                await asyncio.sleep(900)
            elif not await run_once(engine, kind):
                await asyncio.sleep(2)
        except Exception as exc:
            log.error("worker=%s failure=%s", kind, type(exc).__name__)
            await asyncio.sleep(15)


async def main():
    logging.basicConfig(level=logging.INFO)
    engine = create_async_engine(settings.database_url, pool_pre_ping=True, hide_parameters=True)
    try:
        await asyncio.gather(*(serve(engine, k) for k in ("import", "poster", "document", "purge")))
    finally:
        await engine.dispose()


if __name__ == "__main__":
    asyncio.run(main())
