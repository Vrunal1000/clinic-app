"""Opt in with `uv run pytest tests/browser_stack.py -s` after frontend npm ci."""

import asyncio
import json
import os
import secrets
import shutil
import socket
import subprocess
from pathlib import Path

import uvicorn
from sqlalchemy.ext.asyncio import create_async_engine

from app import worker
from app.core.config import settings
from app.main import create_app
from app.services import documents, patient_pdf, storage
from scripts.seed_demo import seed


def render_in_linux(kind, paper, source):
    """Use the local worker image for real print tests on machines without Pango."""
    result = subprocess.run(
        [
            "docker",
            "run",
            "--rm",
            "--network=none",
            "-i",
            "clinic-print-test",
            "python",
            "-c",
            "import json,sys; from app.services.patient_pdf import render_patient; "
            "sys.stdout.buffer.write(render_patient(*json.load(sys.stdin)))",
        ],
        input=json.dumps([kind, paper, source]).encode(),
        stdout=subprocess.PIPE,
        check=True,
        timeout=35,
    )
    return result.stdout


async def test_browser_stack(database, print_database, monkeypatch):
    """Drive Next and FastAPI against a disposable database. No demo or cloud writes."""
    password = secrets.token_urlsafe(30)
    await seed(database[1], password)
    objects = {}
    monkeypatch.setattr(storage, "put", lambda key, data, *args: objects.update({key: data}))
    monkeypatch.setattr(storage, "get", objects.__getitem__)
    monkeypatch.setattr(documents, "read_document", lambda key, mime: objects[key])
    if os.getenv("E2E_PRINT_DOCKER") == "1":
        monkeypatch.setattr(patient_pdf, "render_patient", render_in_linux)
    monkeypatch.setattr(settings, "tariff_ai_enabled", False)
    engine = create_async_engine(database[0])
    printing = create_async_engine(print_database, hide_parameters=True)
    config = uvicorn.Config(create_app(database[0]), log_level="warning", proxy_headers=False)
    server = uvicorn.Server(config)
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        origin = f"http://127.0.0.1:{sock.getsockname()[1]}"
        api = asyncio.create_task(server.serve(sockets=[sock]))
        jobs = [
            asyncio.create_task(worker.serve(engine, "import")),
            asyncio.create_task(worker.serve(printing, "patient")),
        ]
        try:
            async with asyncio.timeout(30):
                while not server.started:
                    if api.done():
                        await api
                        raise RuntimeError("Test API did not start")
                    await asyncio.sleep(0.1)
            runner = await asyncio.create_subprocess_exec(
                shutil.which("npm"),
                "run",
                "test:e2e",
                *(["--", "billing.spec.ts"] if os.getenv("E2E_BILLING_ONLY") == "1" else []),
                cwd=Path(__file__).resolve().parents[2] / "frontend",
                env={
                    **os.environ,
                    "NEXT_PUBLIC_API_URL": origin,
                    "DEMO_PASSWORD": password,
                    "E2E_PORT": os.getenv("E2E_PORT", "3187"),
                    "E2E_DISPOSABLE_DB": "1",
                },
            )
            assert await runner.wait() == 0
        finally:
            server.should_exit = True
            for job in jobs:
                job.cancel()
            await asyncio.gather(*jobs, return_exceptions=True)
            await api
            await asyncio.gather(printing.dispose(), engine.dispose())
