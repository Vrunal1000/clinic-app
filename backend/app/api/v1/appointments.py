from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Header, HTTPException, Query
from pydantic import UUID4
from sqlalchemy import func, select, text

from app.api.dependencies import Tenant
from app.appointment_retention import retention
from app.core.config import settings
from app.db.session import Db
from app.models.appointments import Appointment
from app.schemas.appointments import (
    AppointmentCreate,
    AppointmentPage,
    AppointmentRead,
    AppointmentUpdate,
)
from app.services.hosts import normalize_host

router = APIRouter(tags=["appointments"], lifespan=retention)


@router.post("/public/appointments", status_code=204)
async def submit_appointment(
    data: AppointmentCreate,
    db: Db,
    host: Annotated[str, Query(min_length=1, max_length=260)],
    slug: Annotated[str, Query(min_length=1, max_length=63, pattern=r"^[a-z0-9-]+$")],
    idempotency_key: Annotated[UUID4, Header()],
):
    try:
        hostname = normalize_host(host)
    except ValueError as exc:
        raise HTTPException(422, "Invalid hostname") from exc
    outcome = await db.scalar(
        text("""
            SELECT clinic.request_appointment(
                :host,:root,:slug,:key,:name,:mobile,:request_type,
                :preferred_date,:preferred_time,:consent
            )
        """),
        {
            "host": hostname,
            "root": settings.root_domain,
            "slug": slug,
            "key": idempotency_key,
            **data.model_dump(),
        },
    )
    if outcome == 204:
        return
    if outcome == 404:
        raise HTTPException(404, "Clinic unavailable")
    if outcome == 409:
        raise HTTPException(409, "Request key already used")
    if outcome == 429:
        raise HTTPException(429, "Too many requests. Try again later.")
    if outcome == 422:
        raise HTTPException(422, "Check the submitted fields")
    raise HTTPException(503, "Request unavailable")


@router.get("/appointments")
async def appointments(
    db: Db,
    tenant: Tenant,
    offset: Annotated[int, Query(ge=0, le=2_147_483_647)] = 0,
    limit: Annotated[int, Query(ge=1, le=100)] = 20,
) -> AppointmentPage:
    scope = Appointment.establishment_id == tenant
    total = await db.scalar(select(func.count()).select_from(Appointment).where(scope))
    rows = await db.scalars(
        select(Appointment)
        .where(scope)
        .order_by(Appointment.created_at.desc(), Appointment.id.desc())
        .offset(offset)
        .limit(limit)
    )
    return AppointmentPage(
        items=[AppointmentRead.model_validate(row) for row in rows], total=total or 0
    )


@router.patch("/appointments/{appointment_id}", status_code=204)
async def update_appointment(appointment_id: UUID, data: AppointmentUpdate, db: Db, tenant: Tenant):
    row = await db.scalar(
        select(Appointment)
        .where(Appointment.id == appointment_id, Appointment.establishment_id == tenant)
        .with_for_update()
    )
    if row is None:
        raise HTTPException(404, "Request not found")
    if row.status != data.expected_status:
        raise HTTPException(409, "Request changed. Refresh and try again.")
    row.status = data.status
