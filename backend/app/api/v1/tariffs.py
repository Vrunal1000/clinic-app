from uuid import UUID

from fastapi import APIRouter, HTTPException
from sqlalchemy import select, text

from app.api.dependencies import Owner, TariffManager, Tenant
from app.db.session import Db
from app.models import TariffItem, TariffVersion
from app.schemas import Page, TariffAdminChange, TariffPatch, TariffPublish, TariffRead, TariffWrite
from app.services.records import Limit, assign, lock_draft, merge, page, publish, required, save

router = APIRouter(tags=["tariffs"])


def draft(tenant):
    return (
        select(TariffItem)
        .join(TariffVersion, TariffVersion.id == TariffItem.version_id)
        .where(
            TariffItem.establishment_id == tenant,
            TariffVersion.establishment_id == tenant,
            TariffVersion.status == "draft",
        )
    )


@router.patch("/tariff-admin")
async def set_tariff_admin(data: TariffAdminChange, db: Db, tenant: Owner) -> dict[str, bool]:
    found = await db.scalar(
        text("SELECT clinic.set_tariff_admin(:tenant,:email,:enabled)"),
        {"tenant": tenant, **data.model_dump()},
    )
    if not found:
        raise HTTPException(404, "Active staff member not found")
    return {"enabled": data.enabled}


@router.get("/tariff-items")
async def listing(
    db: Db, tenant: Tenant, limit: Limit = 50, cursor: UUID | None = None
) -> Page[TariffRead]:
    return await page(db, draft(tenant), TariffItem, TariffRead, limit, cursor)


@router.post("/tariff-items", status_code=201)
async def create(data: TariffWrite, db: Db, tenant: TariffManager) -> TariffRead:
    version = await lock_draft(db, tenant)
    item = TariffItem(establishment_id=tenant, version_id=version.id, **data.columns())
    return await save(db, item, TariffRead)


@router.get("/tariff-items/{id}")
async def detail(id: UUID, db: Db, tenant: Tenant) -> TariffRead:
    row = await required(db, draft(tenant).where(TariffItem.id == id))
    return TariffRead.model_validate(row, from_attributes=True)


async def editable_item(db, tenant: UUID, id: UUID) -> TariffItem:
    version = await lock_draft(db, tenant)
    return await required(
        db,
        select(TariffItem)
        .where(
            TariffItem.establishment_id == tenant,
            TariffItem.version_id == version.id,
            TariffItem.id == id,
        )
        .with_for_update(),
    )


@router.patch("/tariff-items/{id}")
async def update(id: UUID, data: TariffPatch, db: Db, tenant: TariffManager) -> TariffRead:
    row = await editable_item(db, tenant, id)
    assign(row, merge(row, data, TariffWrite).columns())
    return await save(db, row, TariffRead)


@router.delete("/tariff-items/{id}", status_code=204)
async def archive(id: UUID, db: Db, tenant: TariffManager):
    row = await editable_item(db, tenant, id)
    row.is_active = False


@router.post("/tariff-versions/publish")
async def publish_draft(data: TariffPublish, db: Db, tenant: TariffManager) -> dict[str, int]:
    return {"version": await publish(db, tenant, data)}
