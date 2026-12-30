"""Opt in with `uv run pytest tests/browser_stack.py -s` after frontend npm ci."""

import asyncio
import os
import secrets
import shutil
import socket
from pathlib import Path

import uvicorn
from sqlalchemy.ext.asyncio import create_async_engine

from app import worker
from app.core.config import settings
from app.main import create_app
from app.services import storage
from scripts.seed_demo import seed


async def test_browser_stack(database, monkeypatch):
    """Drive Next and FastAPI against a disposable database. No demo or cloud writes."""
    password = secrets.token_urlsafe(30)
    await seed(database[1], password)
    objects = {}
    monkeypatch.setattr(storage, "put", lambda key, data, *args: objects.update({key: data}))
    monkeypatch.setattr(storage, "get", objects.__getitem__)
    monkeypatch.setattr(settings, "tariff_ai_enabled", False)
    engine = create_async_engine(database[0])
    config = uvicorn.Config(create_app(database[0]), log_level="warning", proxy_headers=False)
    server = uvicorn.Server(config)
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        origin = f"http://127.0.0.1:{sock.getsockname()[1]}"
        api = asyncio.create_task(server.serve(sockets=[sock]))
        jobs = asyncio.create_task(worker.serve(engine, "import"))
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
            jobs.cancel()
            await asyncio.gather(jobs, return_exceptions=True)
            await api
            await engine.dispose()
