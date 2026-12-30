from uuid import UUID

from fastapi import APIRouter
from sqlalchemy import select

from app.api.dependencies import Owner, Tenant
from app.db.session import Db
from app.models import Practitioner
from app.schemas import Page, PractitionerPatch, PractitionerRead, PractitionerWrite
from app.services.records import Limit, assign, page, required, save

router = APIRouter(prefix="/practitioners", tags=["practitioners"])


def doctors(tenant):
    return select(Practitioner).where(Practitioner.establishment_id == tenant)


@router.get("")
async def listing(
    db: Db, tenant: Tenant, limit: Limit = 50, cursor: UUID | None = None
) -> Page[PractitionerRead]:
    return await page(db, doctors(tenant), Practitioner, PractitionerRead, limit, cursor)


@router.post("", status_code=201)
async def create(data: PractitionerWrite, db: Db, tenant: Owner) -> PractitionerRead:
    return await save(
        db, Practitioner(establishment_id=tenant, **data.model_dump()), PractitionerRead
    )


@router.get("/{id}")
async def detail(id: UUID, db: Db, tenant: Tenant) -> PractitionerRead:
    row = await required(db, doctors(tenant).where(Practitioner.id == id))
    return PractitionerRead.model_validate(row, from_attributes=True)


@router.patch("/{id}")
async def update(id: UUID, data: PractitionerPatch, db: Db, tenant: Owner) -> PractitionerRead:
    row = await required(db, doctors(tenant).where(Practitioner.id == id).with_for_update())
    assign(row, data.model_dump(exclude_unset=True))
    return await save(db, row, PractitionerRead)


@router.delete("/{id}", status_code=204)
async def archive(id: UUID, db: Db, tenant: Owner):
    row = await required(db, doctors(tenant).where(Practitioner.id == id))
    row.is_active = False
