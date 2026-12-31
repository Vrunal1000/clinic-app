"""Hourly cleanup while the API is running, including catch-up on startup."""

import asyncio
import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI
from sqlalchemy import text
from sqlalchemy.ext.asyncio import async_sessionmaker

logger = logging.getLogger(__name__)


async def purge(sessions: async_sessionmaker):
    async with sessions.begin() as db:
        await db.execute(text("SELECT clinic.expire_appointments()"))


async def run(sessions: async_sessionmaker):
    while True:
        try:
            await purge(sessions)
        except Exception:
            # Never log the driver exception, parameters or connection details.
            logger.error("Appointment retention failed; retrying in one hour")
        await asyncio.sleep(3600)


@asynccontextmanager
async def retention(app: FastAPI):
    task = asyncio.create_task(run(app.state.sessions))
    try:
        yield
    finally:
        task.cancel()
        await asyncio.gather(task, return_exceptions=True)
