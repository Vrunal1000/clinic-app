"""Create and remove only a fresh, randomly named local test database."""

import asyncio
import os
import subprocess
import sys
from uuid import uuid4

import asyncpg
import httpx
import pytest
from sqlalchemy.engine import make_url


@pytest.fixture(scope="session")
def database():
    from app.core.config import settings

    name = "clinic_test_" + uuid4().hex
    root = make_url(
        os.getenv(
            "TEST_MIGRATION_URL",
            "postgresql://clinic_migrator:local_migrator_only@127.0.0.1:5433/clinic",
        )
    )
    runtime = make_url(settings.database_url)
    assert root.host in {"localhost", "127.0.0.1"} and settings.environment != "production"
    assert (runtime.host, runtime.port) == (root.host, root.port)

    async def execute(sql):
        conn = await asyncpg.connect(root.set(drivername="postgresql").render_as_string(False))
        try:
            await conn.execute(sql)
        finally:
            await conn.close()

    url = root.set(drivername="postgresql+asyncpg", database=name).render_as_string(False)
    asyncio.run(execute(f"CREATE DATABASE {name}"))
    try:
        for args in (["upgrade", "head"], ["downgrade", "base"], ["upgrade", "head"], ["check"]):
            subprocess.run(
                [sys.executable, "-m", "alembic", *args],
                check=True,
                env={**os.environ, "MIGRATION_URL": url},
            )
        yield runtime.set(database=name).render_as_string(False), url
    finally:
        asyncio.run(execute(f"DROP DATABASE {name} WITH (FORCE)"))


@pytest.fixture(scope="session")
def print_database(database):
    runtime = make_url(database[0])
    return runtime.set(
        username="clinic_print", password=os.getenv("CLINIC_PRINT_PASSWORD", "local_print_only")
    ).render_as_string(False)


@pytest.fixture
async def client(database):
    from app.main import create_app

    app = create_app(database[0])
    async with (
        app.router.lifespan_context(app),
        httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://test/api/v1/"
        ) as api,
    ):
        yield api
