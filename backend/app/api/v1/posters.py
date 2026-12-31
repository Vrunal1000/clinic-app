"""Private, tenant-scoped poster jobs. Download tickets never replace staff authentication."""

from datetime import UTC, datetime, timedelta
from typing import Annotated, Literal
from uuid import UUID

import jwt
from fastapi import APIRouter, HTTPException, Query, Response
from pydantic import BaseModel, ConfigDict
from sqlalchemy import text

from app.api.dependencies import Actor, TariffManager
from app.api.v1.documents import file_response, read_file
from app.core.config import settings
from app.core.security import ISSUER
from app.db.session import Db
from app.services.documents import poster_key, qr_template

router = APIRouter(prefix="/documents", tags=["documents"])
_AUDIENCE = "clinic-poster-download"


class PosterRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    kind: Literal["poster_rates", "poster_doctors", "poster_rights"]
    format: Literal["a3", "a4"]


class PosterStatus(BaseModel):
    id: UUID
    status: Literal["queued", "ready", "failed"]
    download_url: str | None = None


def _ticket(document: UUID, actor: UUID, now: datetime) -> str:
    return jwt.encode(
        {
            "iss": ISSUER,
            "aud": _AUDIENCE,
            "sub": str(actor),
            "document": str(document),
            "iat": now,
            "exp": now + timedelta(minutes=5),
        },
        settings.jwt_secret.get_secret_value(),
        algorithm="HS256",
    )


def _verify_ticket(ticket: str, document: UUID, actor: UUID):
    try:
        claims = jwt.decode(
            ticket,
            settings.jwt_secret.get_secret_value(),
            algorithms=["HS256"],
            audience=_AUDIENCE,
            issuer=ISSUER,
            subject=str(actor),
            options={"require": ["iat", "exp", "sub", "document"]},
        )
        if claims["document"] != str(document):
            raise jwt.InvalidTokenError()
    except jwt.InvalidTokenError as exc:
        raise HTTPException(403, "Invalid or expired download. Refresh the poster.") from exc


async def _record(db: Db, tenant: UUID, document: UUID, *, download: bool = False):
    result = await db.execute(
        text("""SELECT kind,paper,artifact,
            CASE WHEN created_at<=statement_timestamp()-interval '1 day'-CAST(:grace AS interval)
                      OR (kind='poster_rates' AND qr_config<>:qr)
                      OR source IS DISTINCT FROM clinic.poster_source(establishment_id,kind)
                 THEN 'failed' WHEN status='running' THEN 'queued' ELSE status END AS status
            FROM clinic.poster_jobs WHERE establishment_id=:tenant AND id=:id"""),
        {
            "tenant": tenant,
            "id": document,
            "qr": qr_template(),
            "grace": timedelta(minutes=5 if download else 0),
        },
    )
    row = result.mappings().one_or_none()
    if row is None:
        raise HTTPException(404, "Poster not found")
    return row


@router.get("/{document_id}", response_model_exclude_none=True)
async def poster_status(
    document_id: UUID, db: Db, tenant: TariffManager, user: Actor
) -> PosterStatus:
    row = await _record(db, tenant, document_id)
    status = PosterStatus(id=document_id, status=row["status"])
    if status.status == "ready":
        ticket = _ticket(document_id, user.id, datetime.now(UTC))
        status.download_url = f"/api/v1/documents/{document_id}/download?ticket={ticket}"
    return status


@router.post("", status_code=202, response_model_exclude_none=True)
async def request_poster(
    data: PosterRequest, db: Db, tenant: TariffManager, user: Actor
) -> PosterStatus:
    document = await db.scalar(
        text("SELECT clinic.request_document(:tenant,:kind,:paper,:qr)"),
        {"tenant": tenant, "kind": data.kind, "paper": data.format, "qr": qr_template()},
    )
    if document is None:
        raise HTTPException(409, "Poster requires 1–2,000 active practitioners or published rates.")
    return await poster_status(document, db, tenant, user)


@router.get(
    "/{document_id}/download",
    response_class=Response,
    responses={200: {"content": {"application/pdf": {}}}},
)
async def download_poster(
    document_id: UUID,
    ticket: Annotated[str, Query(max_length=1024)],
    db: Db,
    tenant: TariffManager,
    user: Actor,
):
    row = await _record(db, tenant, document_id, download=True)
    _verify_ticket(ticket, document_id, user.id)
    if row["status"] != "ready":
        raise HTTPException(409, "Poster not ready or out of date.")
    key = poster_key(tenant, document_id, row["artifact"])

    async def recover_missing():
        await db.execute(
            text("SELECT clinic.recover_document(:id,:lost)"),
            {"id": document_id, "lost": row["artifact"]},
        )
        # This request has no other writes. Preserve recovery across the 503 response.
        await db.commit()

    data = await read_file(key, "application/pdf", on_missing=recover_missing)
    if row != await _record(db, tenant, document_id, download=True):
        raise HTTPException(409, "Poster changed. Request a new copy.")
    name = f"{row['kind']}-{row['paper']}"
    return file_response(data, "application/pdf", name, True)
