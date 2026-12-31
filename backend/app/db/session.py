from collections.abc import AsyncIterator
from typing import Annotated
from uuid import UUID

from fastapi import Depends, Request
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession


async def get_db(request: Request) -> AsyncIterator[AsyncSession]:
    async with request.app.state.sessions.begin() as session:
        yield session


Db = Annotated[AsyncSession, Depends(get_db, scope="function")]


async def set_context(session: AsyncSession, user_id: UUID, tenant_id: UUID | None = None):
    await session.execute(
        text(
            "SELECT set_config('app.user_id',:actor,true), set_config('app.tenant_id',:tenant,true)"
        ),
        {"actor": str(user_id), "tenant": str(tenant_id) if tenant_id else ""},
    )
