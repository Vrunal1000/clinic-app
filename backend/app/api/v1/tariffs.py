from uuid import UUID

from fastapi import APIRouter
from sqlalchemy import select

from app.api.dependencies import Owner, Tenant
from app.db.session import Db
from app.models import TariffItem, TariffVersion
from app.schemas import Page, TariffPatch, TariffRead, TariffWrite
from app.services.records import Limit, assign, draft_id, merge, page, publish, required, save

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


@router.get("/tariff-items")
async def listing(
    db: Db, tenant: Tenant, limit: Limit = 50, cursor: UUID | None = None
) -> Page[TariffRead]:
    return await page(db, draft(tenant), TariffItem, TariffRead, limit, cursor)


@router.post("/tariff-items", status_code=201)
async def create(data: TariffWrite, db: Db, tenant: Owner) -> TariffRead:
    item = TariffItem(
        establishment_id=tenant, version_id=await draft_id(db, tenant), **data.columns()
    )
    return await save(db, item, TariffRead)


@router.get("/tariff-items/{id}")
async def detail(id: UUID, db: Db, tenant: Tenant) -> TariffRead:
    row = await required(db, draft(tenant).where(TariffItem.id == id))
    return TariffRead.model_validate(row, from_attributes=True)


@router.patch("/tariff-items/{id}")
async def update(id: UUID, data: TariffPatch, db: Db, tenant: Owner) -> TariffRead:
    row = await required(
        db, draft(tenant).where(TariffItem.id == id).with_for_update(of=TariffItem)
    )
    assign(row, merge(row, data, TariffWrite).columns())
    return await save(db, row, TariffRead)


@router.delete("/tariff-items/{id}", status_code=204)
async def archive(id: UUID, db: Db, tenant: Owner):
    row = await required(db, draft(tenant).where(TariffItem.id == id))
    row.is_active = False


@router.post("/tariff-versions/publish")
async def publish_draft(db: Db, tenant: Owner) -> dict[str, int]:
    return {"version": await publish(db, tenant)}
