"""Private print jobs. Download tickets never replace clinic authentication."""

from datetime import UTC, datetime, timedelta
from typing import Annotated, Literal
from uuid import UUID

import jwt
from fastapi import APIRouter, HTTPException, Query, Response
from pydantic import BaseModel, ConfigDict
from sqlalchemy import text

from app.api.dependencies import Actor, Tenant, require_tariff_manager
from app.api.v1.documents import file_response, read_file
from app.core.config import settings
from app.core.security import ISSUER
from app.db.session import Db
from app.services.documents import patient_key, poster_key, qr_template

router = APIRouter(prefix="/documents", tags=["documents"])
_AUDIENCE = "clinic-poster-download"
_PATIENT_AUDIENCE = "clinic-patient-download"


class PosterRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    kind: Literal["poster_rates", "poster_doctors", "poster_rights"]
    format: Literal["a3", "a4"]


class PatientRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    kind: Literal["bill", "estimate"]
    record_id: UUID
    format: Literal["a4", "thermal"]


class PrintStatus(BaseModel):
    id: UUID
    status: Literal["queued", "ready", "failed"]
    download_url: str | None = None


def _ticket(document: UUID, actor: UUID, now: datetime, *, patient: bool = False) -> str:
    return jwt.encode(
        {
            "iss": ISSUER,
            "aud": _PATIENT_AUDIENCE if patient else _AUDIENCE,
            "sub": str(actor),
            "document": str(document),
            "iat": now,
            "exp": now + timedelta(minutes=5),
        },
        settings.jwt_secret.get_secret_value(),
        algorithm="HS256",
    )


def _verify_ticket(ticket: str, document: UUID, actor: UUID, *, patient: bool):
    try:
        claims = jwt.decode(
            ticket,
            settings.jwt_secret.get_secret_value(),
            algorithms=["HS256"],
            audience=_PATIENT_AUDIENCE if patient else _AUDIENCE,
            issuer=ISSUER,
            subject=str(actor),
            options={"require": ["iat", "exp", "sub", "document"]},
        )
        if claims["document"] != str(document):
            raise jwt.InvalidTokenError()
    except jwt.InvalidTokenError as exc:
        raise HTTPException(403, "Invalid or expired download. Refresh the document.") from exc


async def _record(db: Db, tenant: UUID, document: UUID, *, download: bool = False):
    params = {
        "tenant": tenant,
        "id": document,
        "grace": timedelta(minutes=5 if download else 0),
    }
    # Both queries run under forced RLS. Paid members can access patient records;
    # only managers can access posters, including on the Starter plan.
    patient = await db.execute(
        text("""SELECT true AS patient, paper, artifact,
            CASE WHEN bill_id IS NULL THEN 'estimate' ELSE 'bill' END AS kind,
            CASE WHEN created_at<=statement_timestamp()-interval '1 hour'-CAST(:grace AS interval)
                      OR NOT clinic.patient_print_current(j)
                 THEN 'failed' WHEN status='running' THEN 'queued' ELSE status END AS status
            FROM clinic.patient_jobs j WHERE establishment_id=:tenant AND id=:id"""),
        params,
    )
    row = patient.mappings().one_or_none()
    if row is not None:
        return row
    result = await db.execute(
        text("""SELECT false AS patient,kind,paper,artifact,
            CASE WHEN created_at<=statement_timestamp()-interval '1 day'-CAST(:grace AS interval)
                      OR (kind='poster_rates' AND qr_config<>:qr)
                      OR source IS DISTINCT FROM clinic.poster_source(establishment_id,kind)
                 THEN 'failed' WHEN status='running' THEN 'queued' ELSE status END AS status
            FROM clinic.poster_jobs WHERE establishment_id=:tenant AND id=:id"""),
        {**params, "qr": qr_template()},
    )
    row = result.mappings().one_or_none()
    if row is None:
        if await db.scalar(text("SELECT clinic.own_poster(:tenant,:id)"), params):
            raise HTTPException(403, "Tariff manager access required")
        raise HTTPException(404, "Document not found")
    return row


@router.get("/{document_id}", response_model_exclude_none=True)
async def document_status(document_id: UUID, db: Db, tenant: Tenant, user: Actor) -> PrintStatus:
    row = await _record(db, tenant, document_id)
    status = PrintStatus(id=document_id, status=row["status"])
    if status.status == "ready":
        ticket = _ticket(document_id, user.id, datetime.now(UTC), patient=row["patient"])
        status.download_url = f"/api/v1/documents/{document_id}/download?ticket={ticket}"
    return status


@router.post("", status_code=202, response_model_exclude_none=True)
async def request_document(
    data: PosterRequest | PatientRequest, db: Db, tenant: Tenant, user: Actor
) -> PrintStatus:
    params = {"tenant": tenant, "kind": data.kind, "paper": data.format}
    if isinstance(data, PatientRequest):
        document = await db.scalar(
            text("SELECT clinic.request_patient_print(:tenant,:kind,:record,:paper)"),
            {**params, "record": data.record_id},
        )
        if document is None:
            raise HTTPException(404, "Record not found")
    else:
        require_tariff_manager(user, tenant)
        document = await db.scalar(
            text("SELECT clinic.request_document(:tenant,:kind,:paper,:qr)"),
            {**params, "qr": qr_template()},
        )
        if document is None:
            raise HTTPException(
                409, "Poster requires 1–2,000 active practitioners or published rates."
            )
    return await document_status(document, db, tenant, user)


@router.get(
    "/{document_id}/download",
    response_class=Response,
    responses={200: {"content": {"application/pdf": {}}}},
)
async def download_document(
    document_id: UUID,
    ticket: Annotated[str, Query(max_length=1024)],
    db: Db,
    tenant: Tenant,
    user: Actor,
):
    row = await _record(db, tenant, document_id, download=True)
    _verify_ticket(ticket, document_id, user.id, patient=row["patient"])
    if row["status"] != "ready":
        raise HTTPException(409, "Document not ready or out of date.")
    make_key = patient_key if row["patient"] else poster_key
    key = make_key(tenant, document_id, row["artifact"])

    async def recover_missing():
        await db.execute(
            text(
                "SELECT clinic.recover_patient_print(:id,:lost)"
                if row["patient"]
                else "SELECT clinic.recover_document(:id,:lost)"
            ),
            {"id": document_id, "lost": row["artifact"]},
        )
        # This request has no other writes. Preserve recovery across the 503 response.
        await db.commit()

    data = await read_file(key, "application/pdf", on_missing=recover_missing)
    if row != await _record(db, tenant, document_id, download=True):
        raise HTTPException(409, "Document changed. Request a new copy.")
    name = f"{row['kind']}-{row['paper']}"
    return file_response(data, "application/pdf", name, True)
