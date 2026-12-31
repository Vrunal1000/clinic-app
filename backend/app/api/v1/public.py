from typing import Annotated

from fastapi import APIRouter, HTTPException, Query
from sqlalchemy import text

from app.api.v1.documents import certificate_type
from app.core.config import settings
from app.db.session import Db
from app.schemas import Storefront
from app.services.hosts import normalize_host

router = APIRouter(prefix="/public/establishments", tags=["storefront"])
Host = Annotated[str, Query(min_length=1, max_length=260)]


async def lookup(db, host, query):
    try:
        hostname = normalize_host(host)
    except ValueError as exc:
        raise HTTPException(422, "Invalid hostname") from exc
    value = await db.scalar(text(query), {"host": hostname, "root": settings.root_domain})
    if value is None:
        raise HTTPException(404, "Clinic not found")
    return value


@router.get("/resolve")
async def resolve(host: Host, db: Db) -> Storefront:
    site = Storefront.model_validate(
        await lookup(db, host, "SELECT clinic.storefront(:host,:root)")
    )
    site.establishment.certificate_type = await certificate_type(db, host)
    return site


@router.get("/slug")
async def slug(host: Host, db: Db) -> dict[str, str]:
    return {"slug": await lookup(db, host, "SELECT clinic.site(:host,:root)")}
