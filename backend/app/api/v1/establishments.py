from uuid import UUID

import dns.asyncresolver
import dns.exception
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import insert, select, text
from starlette.concurrency import run_in_threadpool

from app.api.dependencies import Actor, Owner, require_platform
from app.core.config import settings
from app.core.security import passwords
from app.db.session import Db
from app.models import Establishment, User
from app.schemas import (
    EstablishmentCreate,
    EstablishmentPatch,
    EstablishmentRead,
    EstablishmentWrite,
    Page,
)
from app.services.hosts import custom_domain
from app.services.records import Limit, assign, merge, page, required, save

router = APIRouter(prefix="/establishments", tags=["establishments"])
platform_only = [Depends(require_platform)]


def directory(user):
    query = select(Establishment)
    if user.role != "superadmin":
        query = query.where(Establishment.id == user.establishment_id)
    return query


def normalize(values):
    if values.get("custom_domain") is not None:
        try:
            values["custom_domain"] = custom_domain(values["custom_domain"], settings.root_domain)
        except ValueError as exc:
            raise HTTPException(422, "Invalid custom domain") from exc
    return values


@router.get("")
async def establishments(
    db: Db, user: Actor, limit: Limit = 50, cursor: UUID | None = None
) -> Page[EstablishmentRead]:
    return await page(db, directory(user), Establishment, EstablishmentRead, limit, cursor)


@router.post("", status_code=201, dependencies=platform_only)
async def provision(data: EstablishmentCreate, db: Db) -> EstablishmentRead:
    values = data.model_dump(exclude={"owner_password", "owner_email", "owner_name"})
    clinic = await save(db, Establishment(**normalize(values)), EstablishmentRead)
    hashed = await run_in_threadpool(passwords.hash, data.owner_password.get_secret_value())
    await db.execute(
        insert(User.__table__)
        .inline()
        .values(
            establishment_id=clinic.id,
            role="clinic_owner",
            hashed_password=hashed,
            email=data.owner_email.lower(),
            full_name=data.owner_name,
        )
    )
    return clinic


@router.get("/{id}")
async def establishment(id: UUID, db: Db, user: Actor) -> EstablishmentRead:
    row = await required(db, directory(user).where(Establishment.id == id))
    return EstablishmentRead.model_validate(row, from_attributes=True)


@router.patch("/{id}")
async def update(id: UUID, data: EstablishmentPatch, db: Db, user: Actor) -> EstablishmentRead:
    platform_fields = {"subscription_tier", "is_active"}
    if user.role not in {"clinic_owner", "superadmin"} or (
        user.role == "clinic_owner" and data.model_fields_set & platform_fields
    ):
        raise HTTPException(403, "Insufficient permissions")
    row = await required(db, directory(user).where(Establishment.id == id).with_for_update())
    values = merge(row, data, EstablishmentWrite).model_dump(include=data.model_fields_set)
    assign(row, normalize(values))
    return await save(db, row, EstablishmentRead)


@router.delete("/{id}", status_code=204, dependencies=platform_only)
async def deactivate(id: UUID, db: Db):
    row = await required(db, select(Establishment).where(Establishment.id == id))
    row.is_active = False


async def domain_settings(db, tenant, id):
    row = await required(
        db, select(Establishment).where(Establishment.id == tenant, Establishment.id == id)
    )
    if not row.custom_domain:
        raise HTTPException(409, "Set a custom domain first")
    return row


@router.get("/{id}/domain-challenge")
async def challenge(id: UUID, db: Db, tenant: Owner) -> dict[str, str]:
    row = await domain_settings(db, tenant, id)
    return {"name": "_clinic-verify." + row.custom_domain, "value": str(row.domain_token)}


@router.post("/{id}/verify-domain")
async def verify(id: UUID, db: Db, tenant: Owner) -> dict[str, bool]:
    row = await domain_settings(db, tenant, id)
    try:
        records = await dns.asyncresolver.resolve(
            "_clinic-verify." + row.custom_domain + ".", "TXT", lifetime=3
        )
    except dns.exception.DNSException as exc:
        raise HTTPException(409, "TXT challenge unavailable") from exc
    if not any(b"".join(rr.strings) == str(row.domain_token).encode() for rr in records):
        raise HTTPException(409, "TXT challenge does not match")
    verified = await db.scalar(
        text("SELECT clinic.verify_domain(:tenant,:host,:token)"),
        {"tenant": tenant, "host": row.custom_domain, "token": row.domain_token},
    )
    if not verified:
        raise HTTPException(409, "Domain changed during verification")
    return {"verified": True}
