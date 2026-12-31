"""Private document management and publication-checked downloads."""

import re
from collections.abc import Awaitable, Callable
from typing import Annotated, Literal
from uuid import UUID, uuid4

from botocore.exceptions import ClientError
from fastapi import APIRouter, BackgroundTasks, HTTPException, Query, Response, UploadFile
from pydantic import BaseModel
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession
from starlette.concurrency import run_in_threadpool

from app.api.dependencies import Owner
from app.core.config import settings
from app.db.session import Db
from app.services import documents, storage
from app.services.certificate_preview import SIGNATURES, content_type
from app.services.hosts import normalize_host

router = APIRouter(tags=["documents"])
Host = Annotated[str, Query(min_length=1, max_length=260)]
Slug = Annotated[str, Query(max_length=63, pattern=r"^[a-z0-9]([a-z0-9-]*[a-z0-9])?$")]
_CERTIFICATE = text("SELECT clinic.public_certificate(:host,:root)")
_RATE_CARD = text("SELECT clinic.public_rate_card(:host,:root)")
_EXT = {"image/jpeg": "jpg", "image/png": "png", "application/pdf": "pdf"}


class CertificateStatus(BaseModel):
    content_type: Literal["application/pdf", "image/png", "image/jpeg"] | None
    needs_reupload: bool


@router.get("/certificate")
async def certificate_status(db: Db, tenant: Owner) -> CertificateStatus:
    row = (
        (
            await db.execute(
                text("""SELECT CASE WHEN NOT c.invalidated AND e.certificate_file_url IS NULL
                      THEN c.content_type END AS content_type,
                    e.certificate_file_url IS NOT NULL OR coalesce(c.invalidated,false) AS needs_reupload
                    FROM establishments e LEFT JOIN clinic.certificates c ON c.establishment_id=e.id
                    WHERE e.id=:tenant"""),
                {"tenant": tenant},
            )
        )
        .mappings()
        .one_or_none()
    )
    if not row:
        raise HTTPException(404, "Clinic not found")
    return CertificateStatus.model_validate(row)


async def _clear_previous(db, tenant, background, revision=None):
    # Serialize pointer changes against profile edits. Avoid holding a row lock
    # while decoding or writing S3. Reject even a change-and-revert (xmin).
    current = await db.scalar(
        text("SELECT xmin::text FROM establishments WHERE id=:tenant FOR UPDATE"),
        {"tenant": tenant},
    )
    if not current or (revision is not None and revision != current):
        raise HTTPException(409, "Clinic changed. Refresh and retry.")
    previous = await db.scalar(
        text("DELETE FROM clinic.certificates WHERE establishment_id=:tenant RETURNING id"),
        {"tenant": tenant},
    )
    await db.execute(
        text("""UPDATE establishments SET certificate_file_url=NULL
                WHERE id=:tenant AND certificate_file_url IS NOT NULL"""),
        {"tenant": tenant},
    )
    if previous:
        # The function-scoped database dependency commits before response tasks run.
        background.add_task(documents.remove_certificate, tenant, previous)


@router.put("/certificate")
async def put_certificate(
    file: UploadFile, db: Db, tenant: Owner, background: BackgroundTasks
) -> CertificateStatus:
    revision = await db.scalar(
        text("""SELECT xmin::text FROM establishments
                WHERE id=:tenant AND registration_status<>'applied'"""),
        {"tenant": tenant},
    )
    if not revision:
        raise HTTPException(409, "Save the issued registration before uploading a certificate.")
    data = await file.read(storage.MAX_UPLOAD + 1)
    if not data or len(data) > storage.MAX_UPLOAD:
        raise HTTPException(422, "Choose a nonempty file of at most 10 MiB.")
    try:
        mime = content_type(data)
        if file.content_type not in {None, "application/octet-stream", mime}:
            raise ValueError("Mismatched media type")
        image = await run_in_threadpool(documents.render_preview, data)
    except ValueError as exc:
        raise HTTPException(
            422, "Choose a valid PNG, JPEG or static PDF of up to 10 pages."
        ) from exc
    except Exception as exc:
        raise HTTPException(503, "Certificate validation unavailable. Retry later.") from exc

    document = uuid4()
    try:
        await run_in_threadpool(documents.save_certificate, tenant, document, data, mime, image)
    except Exception as exc:
        raise HTTPException(503, "Certificate storage unavailable.") from exc
    try:
        await _clear_previous(db, tenant, background, revision)
        await db.execute(
            text("""INSERT INTO clinic.certificates(establishment_id,id,content_type)
                    VALUES(:tenant,:id,:mime)"""),
            {"tenant": tenant, "id": document, "mime": mime},
        )
    except Exception:
        await run_in_threadpool(documents.remove_certificate, tenant, document)
        raise
    return CertificateStatus(content_type=mime, needs_reupload=False)


@router.delete("/certificate", status_code=204)
async def delete_certificate(db: Db, tenant: Owner, background: BackgroundTasks):
    await _clear_previous(db, tenant, background)


async def _lookup(db, host, query):
    try:
        hostname = normalize_host(host)
    except ValueError as exc:
        raise HTTPException(422, "Invalid hostname") from exc
    return await db.scalar(query, {"host": hostname, "root": settings.root_domain})


async def certificate_type(db: AsyncSession, host: str) -> str | None:
    certificate = await _lookup(db, host, _CERTIFICATE)
    return certificate["content_type"] if certificate else None


async def _published(db, host, slug, query, version=None):
    row = await _lookup(db, host, query)
    if not row or row["slug"] != slug:
        raise HTTPException(404, "Document not found")
    if version is not None and row["version"] != version:
        raise HTTPException(409, "Rates changed. Refresh before downloading.")
    return row


async def read_file(
    key: str, mime: str, *, on_missing: Callable[[], Awaitable[None]] | None = None
) -> bytes:
    try:
        return await run_in_threadpool(documents.read_document, key, mime)
    except Exception as exc:
        if (
            on_missing is not None
            and isinstance(exc, ClientError)
            and exc.response.get("Error", {}).get("Code") == "NoSuchKey"
        ):
            await on_missing()
        raise HTTPException(503, "Document unavailable. Retry later.") from exc


def file_response(data, mime, name, download):
    disposition = "attachment" if download else "inline"
    return Response(
        data,
        media_type=mime,
        headers={
            "Cache-Control": "private, no-store",
            "Content-Disposition": f'{disposition}; filename="{name}.{_EXT[mime]}"',
            "Content-Security-Policy": (
                "default-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'"
            ),
            "X-Content-Type-Options": "nosniff",
        },
    )


@router.get(
    "/public/certificate",
    response_class=Response,
    responses={200: {"content": {mime: {} for mime in SIGNATURES}}},
)
async def public_certificate(
    db: Db, host: Host, slug: Slug, preview: bool = False, download: bool = False
):
    if preview and download:
        raise HTTPException(422, "Choose either preview or download.")
    row = await _published(db, host, slug, _CERTIFICATE)
    mime = "image/jpeg" if preview else row["content_type"]
    key = documents.certificate_key(UUID(row["tenant"]), UUID(row["id"]), preview=preview)
    data = await read_file(key, mime)
    if row != await _published(db, host, slug, _CERTIFICATE):
        raise HTTPException(404, "Certificate replaced")
    return file_response(data, mime, "registration-certificate", download)


@router.get(
    "/public/rate-card",
    response_class=Response,
    responses={200: {"content": {"application/pdf": {}}}},
)
async def public_rate_card(
    db: Db, host: Host, slug: Slug, version: Annotated[int, Query(ge=1, le=2147483647)]
):
    row = await _published(db, host, slug, _RATE_CARD, version)
    key = row["key"]
    prefix = f"posters/{UUID(row['tenant'])}/{version}/"
    if not key or not re.fullmatch(re.escape(prefix) + r"[a-f0-9-]{36}\.pdf", key):
        raise HTTPException(503, "Rate card is not ready. Retry later.")
    data = await read_file(key, "application/pdf")
    if row != await _published(db, host, slug, _RATE_CARD, version):
        raise HTTPException(409, "Rate card changed. Refresh before downloading.")
    return file_response(data, "application/pdf", f"rate-card-v{version}", True)
