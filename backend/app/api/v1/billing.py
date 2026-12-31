from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Header, HTTPException
from sqlalchemy import text

from app.api.dependencies import TariffManager, Tenant
from app.db.session import Db
from app.schemas import Page
from app.schemas.billing import (
    BillCancellation,
    BillCharge,
    BillCreate,
    BillingRate,
    BillPatch,
    BillRead,
    EstimateCharge,
    EstimateCreate,
    EstimateDecision,
    EstimateRead,
)
from app.services import billing
from app.services.records import Limit


async def require_billing(db: Db, tenant: Tenant):
    if not await db.scalar(text("SELECT clinic.billing_allowed(:tenant)"), {"tenant": tenant}):
        raise HTTPException(402, billing.ERRORS["PLAN_REQUIRED"][1])


router = APIRouter(tags=["billing"], dependencies=[Depends(require_billing)])
DraftRevision = Annotated[UUID, Header(alias="X-Draft-Revision")]


@router.get("/billing/rates")
async def billing_rates(
    db: Db, tenant: Tenant, limit: Limit = 50, cursor: UUID | None = None
) -> Page[BillingRate]:
    return await billing.rates(db, tenant, limit, cursor)


@router.get("/estimates")
async def estimates(
    db: Db, tenant: Tenant, limit: Limit = 50, cursor: UUID | None = None
) -> Page[EstimateRead]:
    return await billing.listing(db, tenant, "estimate", limit, cursor)


@router.post("/estimates", status_code=201)
async def create_estimate(db: Db, tenant: Tenant, data: EstimateCreate) -> EstimateRead:
    return await billing.command(db, tenant, "estimate", "create_estimate", data=data)


@router.get("/estimates/{id}")
async def get_estimate(db: Db, tenant: Tenant, id: UUID) -> EstimateRead:
    return await billing.detail(db, tenant, "estimate", id)


@router.post("/estimates/{id}/lines")
async def add_estimate_line(db: Db, tenant: Tenant, id: UUID, data: EstimateCharge) -> EstimateRead:
    return await billing.command(db, tenant, "estimate", "add_estimate_line", id, data)


@router.delete("/estimates/{id}/lines/{line_id}")
async def remove_estimate_line(db: Db, tenant: Tenant, id: UUID, line_id: UUID) -> EstimateRead:
    return await billing.command(
        db, tenant, "estimate", "remove_estimate_line", id, line_id=line_id
    )


@router.post("/estimates/{id}/issue")
async def issue_estimate(db: Db, tenant: Tenant, id: UUID, revision: DraftRevision) -> EstimateRead:
    return await billing.command(db, tenant, "estimate", "issue", id, revision=revision)


@router.post("/estimates/{id}/decision")
async def decide_estimate(db: Db, tenant: Tenant, id: UUID, data: EstimateDecision) -> EstimateRead:
    return await billing.command(db, tenant, "estimate", "decision", id, data)


@router.get("/bills")
async def bills(
    db: Db, tenant: Tenant, limit: Limit = 50, cursor: UUID | None = None
) -> Page[BillRead]:
    return await billing.listing(db, tenant, "bill", limit, cursor)


@router.post("/bills", status_code=201)
async def create_bill(db: Db, tenant: Tenant, data: BillCreate) -> BillRead:
    return await billing.command(db, tenant, "bill", "create_bill", data=data)


@router.get("/bills/{id}")
async def get_bill(db: Db, tenant: Tenant, id: UUID) -> BillRead:
    return await billing.detail(db, tenant, "bill", id)


@router.patch("/bills/{id}")
async def patch_bill(db: Db, tenant: Tenant, id: UUID, data: BillPatch) -> BillRead:
    return await billing.command(db, tenant, "bill", "patch", id, data)


@router.post("/bills/{id}/lines")
async def add_bill_line(db: Db, tenant: Tenant, id: UUID, data: BillCharge) -> BillRead:
    return await billing.command(db, tenant, "bill", "add_bill_line", id, data)


@router.delete("/bills/{id}/lines/{line_id}")
async def remove_bill_line(db: Db, tenant: Tenant, id: UUID, line_id: UUID) -> BillRead:
    return await billing.command(db, tenant, "bill", "remove_bill_line", id, line_id=line_id)


@router.post("/bills/{id}/finalize")
async def finalize_bill(
    db: Db,
    tenant: Tenant,
    id: UUID,
    idempotency_key: Annotated[UUID, Header()],
    revision: DraftRevision,
) -> BillRead:
    return await billing.command(
        db, tenant, "bill", "finalize", id, key=idempotency_key, revision=revision
    )


@router.post("/bills/{id}/cancel")
async def cancel_bill(db: Db, tenant: TariffManager, id: UUID, data: BillCancellation) -> BillRead:
    return await billing.command(db, tenant, "bill", "cancel", id, data)


@router.post("/bills/{id}/reissue", status_code=201)
async def reissue_bill(db: Db, tenant: TariffManager, id: UUID) -> BillRead:
    return await billing.command(db, tenant, "bill", "reissue", id)
