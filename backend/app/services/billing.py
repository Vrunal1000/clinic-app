from typing import Literal
from uuid import UUID

from fastapi import HTTPException
from sqlalchemy import bindparam, case, func, select, text, true
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import Bill, Estimate, TariffItem, TariffVersion
from app.schemas import Page
from app.schemas.billing import BillingInput, BillingRate
from app.services.records import page

Kind = Literal["bill", "estimate"]

# Only return known, patient-independent messages. SQLSTATE 23514 also protects
# direct table writes, where callers expect a PostgreSQL check violation.
ERRORS = {
    "PLAN_REQUIRED": (402, "A Practice or Hospital plan is required"),
    "NOT_FOUND": (404, "Record not found"),
    "TARIFF_SUPERSEDED": (409, "Use the current published rates to start a new draft"),
    "DOCUMENT_LOCKED": (409, "This document cannot be changed in its current state"),
    "RATE_EXCEEDS_TARIFF": (422, "Price exceeds the displayed rate"),
    "CONSENT_REQUIRED": (422, "A consented estimate for this patient is required"),
    "ESTIMATE_EXCEEDED": (422, "Price or quantity exceeds the consented estimate"),
}


async def rates(
    db: AsyncSession, tenant: UUID, limit: int, cursor: UUID | None
) -> Page[BillingRate]:
    statement = (
        select(TariffItem)
        .join(TariffVersion, TariffVersion.id == TariffItem.version_id)
        .where(
            TariffItem.establishment_id == tenant,
            TariffVersion.establishment_id == tenant,
            TariffVersion.status == "published",
            TariffItem.is_active,
        )
    )
    return await page(db, statement, TariffItem, BillingRate, limit, cursor)


def records(tenant: UUID, kind: Kind):
    if kind == "bill":
        model = Bill
        fields = (Bill.invoice_number.label("number"), Bill.cancel_reason, Bill.replaces_bill_id)
    else:
        model = Estimate
        fields = (Estimate.number, Estimate.reason)
    charges = (
        func.clinic.billing_lines(model.establishment_id, kind, model.id)
        .table_valued("lines", "total")
        .lateral()
    )
    return (
        select(
            model.id,
            model.revision,
            model.patient_name,
            model.patient_phone,
            model.status,
            model.created_at,
            case((model.status == "draft", charges.c.total), else_=model.total_paise).label(
                "total_paise"
            ),
            charges.c.lines,
            *fields,
        )
        .select_from(model)
        .join(charges, true())
        .where(model.establishment_id == tenant)
    )


async def listing(db: AsyncSession, tenant: UUID, kind: Kind, limit: int, cursor: UUID | None):
    statement = records(tenant, kind)
    identity = statement.selected_columns.id
    if cursor:
        statement = statement.where(identity > cursor)
    rows = (await db.execute(statement.order_by(identity).limit(limit + 1))).mappings().all()
    return {
        "items": rows[:limit],
        "next_cursor": rows[limit - 1]["id"] if len(rows) > limit else None,
    }


async def detail(db: AsyncSession, tenant: UUID, kind: Kind, record_id: UUID):
    statement = records(tenant, kind)
    row = (
        (await db.execute(statement.where(statement.selected_columns.id == record_id)))
        .mappings()
        .one_or_none()
    )
    if row is None:
        raise HTTPException(404, "Record not found")
    return row


async def command(
    db: AsyncSession,
    tenant: UUID,
    kind: Kind,
    operation: str,
    record_id: UUID | None = None,
    data: BillingInput | None = None,
    **identifiers: UUID,
):
    payload = data.model_dump(mode="json", exclude_unset=True) if data else {}
    payload.update({key: str(value) for key, value in identifiers.items()})
    result = await db.scalar(
        text("SELECT clinic.billing_command(:tenant,:operation,:record_id,:payload)").bindparams(
            bindparam("payload", type_=JSONB)
        ),
        {"tenant": tenant, "operation": operation, "record_id": record_id, "payload": payload},
    )
    if result is None:
        raise HTTPException(404, "Record not found")
    return await detail(db, tenant, kind, result)
