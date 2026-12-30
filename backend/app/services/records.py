from typing import Annotated
from uuid import UUID

from fastapi import HTTPException, Query
from pydantic import BaseModel, ValidationError
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import TariffVersion
from app.schemas import Page, TariffPublish

Limit = Annotated[int, Query(ge=1, le=100)]


async def page(db: AsyncSession, stmt, model, output, limit: int, cursor: UUID | None):
    if cursor:
        stmt = stmt.where(model.id > cursor)
    rows = (await db.scalars(stmt.order_by(model.id).limit(limit + 1))).all()
    return Page[output](
        items=[output.model_validate(row, from_attributes=True) for row in rows[:limit]],
        next_cursor=rows[limit - 1].id if len(rows) > limit else None,
    )


async def required(db: AsyncSession, stmt):
    row = await db.scalar(stmt)
    if row is None:
        raise HTTPException(404, "Record not found")
    return row


async def save(db: AsyncSession, row, output):
    db.add(row)
    await db.flush()
    await db.refresh(row)
    return output.model_validate(row, from_attributes=True)


def merge(row, patch: BaseModel, schema):
    values = schema.model_validate(row, from_attributes=True).model_dump()
    try:
        return schema.model_validate(values | patch.model_dump(exclude_unset=True))
    except ValidationError as exc:
        raise HTTPException(422, "Invalid field combination") from exc


def assign(row, data: dict):
    for field, value in data.items():
        setattr(row, field, value)


STALE_DRAFT = "Draft changed. Refresh and compare the latest rates before trying again."


async def lock_draft(db: AsyncSession, tenant: UUID) -> TariffVersion:
    """Lock before reading items; refresh the revision after any wait on another editor."""
    locked = await db.scalar(text("SELECT clinic.lock_draft(:tenant)"), {"tenant": tenant})
    if locked is None:
        raise HTTPException(409, STALE_DRAFT)
    draft = await db.get(TariffVersion, locked, populate_existing=True)
    if draft is None or draft.establishment_id != tenant or draft.status != "draft":
        raise HTTPException(409, STALE_DRAFT)
    return draft


async def draft_id(db: AsyncSession, tenant: UUID) -> UUID:
    return (await lock_draft(db, tenant)).id


async def publish(db: AsyncSession, tenant: UUID, expected: TariffPublish | None = None) -> int:
    if expected is None:  # Internal demo seeding only; the HTTP body is required.
        return await db.scalar(text("SELECT clinic.publish(:tenant)"), {"tenant": tenant})
    version = await db.scalar(
        text("SELECT clinic.publish(:tenant,:draft_id,:revision)"),
        {"tenant": tenant, **expected.model_dump()},
    )
    if version is None:
        raise HTTPException(409, STALE_DRAFT)
    return version
