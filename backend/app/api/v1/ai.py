"""Authenticated tariff staging. Job IDs and tenant identities never come from model output."""

import hashlib
import json
from typing import Annotated
from uuid import UUID, uuid4

from fastapi import APIRouter, Header, HTTPException, Query, Response, UploadFile
from sqlalchemy import text
from starlette.concurrency import run_in_threadpool

from app.api.dependencies import Actor, Owner, TariffManager
from app.core.config import settings
from app.db.session import Db
from app.models import Establishment, TariffItem
from app.schemas.review import (
    Apply,
    Dashboard,
    Decision,
    JobRef,
    PosterAction,
    PublishedVersion,
    Review,
)
from app.services import review, storage
from app.services.records import assign, lock_draft

router = APIRouter(prefix="/ai/parse-tariffs", tags=["tariff imports"])


async def job_record(db, tenant, job_id, *, lock=False):
    sql = """SELECT * FROM clinic.tariff_jobs WHERE establishment_id=:t AND id=:id
      AND kind='import' AND created_at>now()-interval '7 days'"""
    result = await db.execute(
        text(sql + (" FOR UPDATE" if lock else " FOR SHARE")), {"t": tenant, "id": job_id}
    )
    job = result.mappings().one_or_none()
    if not job:
        raise HTTPException(404, "Import not found or expired.")
    return job


async def current_poster(db, tenant, version=None):
    record = (
        (
            await db.execute(
                text("""SELECT j.id,j.result,j.status,j.displayed,v.version
      FROM clinic.tariff_jobs j JOIN tariff_versions v ON v.id=j.version_id
      WHERE j.establishment_id=:t AND j.kind='poster' AND v.status='published'"""),
                {"t": tenant},
            )
        )
        .mappings()
        .one_or_none()
    )
    if version is not None and (not record or record["version"] != version):
        raise HTTPException(409, "Rates changed. Refresh before using the poster.")
    return record


@router.get("")
async def dashboard(db: Db, tenant: TariffManager, user: Actor) -> Dashboard:
    draft, live = await review.versions(db, tenant)
    after = review.published_fields(await review.draft_items(db, tenant, draft.id))
    before = review.published_fields(await review.draft_items(db, tenant, live.id)) if live else {}
    changes = [
        dict(code=k, before=before.get(k), after=after.get(k))
        for k in sorted(before.keys() | after.keys())
        if before.get(k) != after.get(k)
    ]
    jobs = (
        (
            await db.execute(
                text("""SELECT id AS job_id,status FROM clinic.tariff_jobs
      WHERE establishment_id=:t AND kind='import' AND status NOT IN ('cancelled','applied')
      AND created_at>now()-interval '7 days' ORDER BY created_at DESC"""),
                {"t": tenant},
            )
        )
        .mappings()
        .all()
    )
    poster = await current_poster(db, tenant)
    return Dashboard(
        draft_id=draft.id,
        revision=draft.revision,
        version=draft.version,
        live_version=live.version if live else None,
        website_live=(await db.get(Establishment, tenant)).is_published,
        owner=user.role == "clinic_owner",
        warnings=await review.warnings(db, tenant),
        jobs=jobs,
        changes=changes,
        poster=poster,
    )


async def reserve(db, tenant):
    used = await db.scalar(
        text("""INSERT INTO clinic.import_usage(establishment_id)
      VALUES(:t) ON CONFLICT(establishment_id,day) DO UPDATE SET hits=clinic.import_usage.hits+1
      WHERE clinic.import_usage.hits<:quota RETURNING hits"""),
        {"t": tenant, "quota": settings.tariff_daily_limit},
    )
    if not used:
        raise HTTPException(429, "Daily import limit reached. Try again after midnight IST.")


@router.post("", status_code=202)
async def upload(
    file: UploadFile,
    db: Db,
    tenant: TariffManager,
    idempotency_key: Annotated[UUID | None, Header()] = None,
) -> JobRef:
    if not settings.tariff_imports_enabled or (
        settings.environment == "production" and not settings.tariff_india_verified
    ):
        raise HTTPException(503, "Imports are not enabled for this environment.")
    data = await file.read(storage.MAX_UPLOAD + 1)
    if not data or len(data) > storage.MAX_UPLOAD:
        raise HTTPException(422, "Choose a nonempty file of at most 10 MB.")
    fingerprint = hashlib.sha256(data).hexdigest()
    params = {"t": tenant, "request": idempotency_key or uuid4()}
    # Serialize simultaneous retries even when neither has committed the first reservation yet.
    await db.execute(
        text("SELECT pg_advisory_xact_lock(hashtextextended(:key,0))"),
        {"key": f"{tenant}:{params['request']}"},
    )
    prior = (
        (
            await db.execute(
                text("""SELECT id,status,fingerprint FROM clinic.tariff_jobs
      WHERE establishment_id=:t AND kind='import' AND request_id=:request"""),
                params,
            )
        )
        .mappings()
        .first()
    )
    if prior:
        if fingerprint != prior["fingerprint"]:
            raise HTTPException(409, "This upload key was already used for another file.")
        return JobRef(job_id=prior["id"], status=prior["status"])
    await reserve(db, tenant)
    draft, _ = await review.versions(db, tenant)
    job_id = uuid4()
    await db.execute(
        text("""INSERT INTO clinic.tariff_jobs
        (id,establishment_id,kind,request_id,fingerprint,version_id,revision)
        VALUES (:id,:t,'import',:request,:hash,:version,:revision)"""),
        params
        | {"id": job_id, "hash": fingerprint, "version": draft.id, "revision": draft.revision},
    )
    try:
        await run_in_threadpool(storage.put, f"imports/{tenant}/{job_id}", data)
    except Exception as exc:
        raise HTTPException(503, "Private storage unavailable. Retry this upload.") from exc
    return JobRef(job_id=job_id, status="queued")


@router.post("/activate")
async def activate(data: PublishedVersion, db: Db, tenant: Owner) -> dict[str, bool]:
    await lock_draft(db, tenant)
    _, live = await review.versions(db, tenant)
    if not live or live.version != data.version:
        raise HTTPException(409, "Published rates changed. Refresh before activating this site.")
    clinic = await db.get(Establishment, tenant)
    clinic.is_published = True
    return {"website_live": True}


@router.get(
    "/poster", response_class=Response, responses={200: {"content": {"application/pdf": {}}}}
)
async def download(db: Db, tenant: TariffManager, version: int):
    poster = await current_poster(db, tenant, version)
    if poster["status"] != "ready":
        raise HTTPException(409, "The poster is not ready.")
    key = poster["result"]["key"]
    if not key.startswith(f"posters/{tenant}/{version}/"):
        raise HTTPException(404, "Poster unavailable.")
    try:
        data = await run_in_threadpool(storage.get, key)
    except Exception as exc:
        raise HTTPException(503, "Could not load this poster.") from exc
    return Response(
        data,
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="tariff-v{version}-A4.pdf"'},
    )


@router.post("/poster")
async def poster_action(data: PosterAction, db: Db, tenant: TariffManager) -> dict[str, bool]:
    await lock_draft(db, tenant)
    poster = await current_poster(db, tenant, data.version)
    if data.action == "retry" and poster["status"] == "failed":
        await db.execute(
            text("""UPDATE clinic.tariff_jobs SET status='queued',available_at=now(),
           attempts=0,error=NULL WHERE id=:id"""),
            {"id": poster["id"]},
        )
    elif data.action == "displayed" and poster["status"] == "ready":
        await db.execute(
            text("UPDATE clinic.tariff_jobs SET displayed=true WHERE id=:id"), {"id": poster["id"]}
        )
    else:
        raise HTTPException(409, "Poster status changed. Refresh and retry.")
    return {"ok": True}


@router.get(
    "/{job_id}/source", response_class=Response, responses={200: {"content": {"image/jpeg": {}}}}
)
async def source(
    job_id: UUID, page: Annotated[int, Query(ge=1, le=10)], db: Db, tenant: TariffManager
):
    job = await job_record(db, tenant, job_id)
    if job["status"] != "review" or not await db.scalar(
        text("""SELECT 1 FROM clinic.import_rows
        WHERE job_id=:id AND source->>'source_page'=:page LIMIT 1"""),
        {"id": job_id, "page": str(page)},
    ):
        raise HTTPException(404, "Page unavailable.")
    try:
        image = await run_in_threadpool(storage.get, f"imports/{tenant}/{job_id}.page-{page}.jpg")
    except Exception as exc:
        raise HTTPException(503, "Could not load this preview.") from exc
    return Response(
        image, media_type="image/jpeg", headers={"Cross-Origin-Resource-Policy": "same-origin"}
    )


@router.get("/{job_id}")
async def status(
    job_id: UUID,
    db: Db,
    tenant: TariffManager,
    offset: Annotated[int, Query(ge=0)] = 0,
    limit: Annotated[int, Query(ge=1, le=100)] = 50,
) -> Review:
    job = await job_record(db, tenant, job_id)
    rows, _ = await review.staging(db, job) if job["status"] == "review" else ([], [])
    return Review(
        job_id=job_id,
        status=job["status"],
        error=job["error"],
        headers=job["headers"]["columns"] if job["status"] == "mapping" else [],
        mapping_sheet=job["headers"]["sheet"] if job["status"] == "mapping" else None,
        draft_id=job["version_id"],
        revision=job["revision"],
        review_revision=job["review_revision"],
        rows=rows[offset : offset + limit],
        warnings=await review.warnings(db, tenant, rows),
        counts=review.counts(rows),
    )


async def save_edit(db, job, decision):
    row = decision.row
    if not row:
        raise HTTPException(422, "Supply a review row.")
    params = {
        "job": job["id"],
        "id": row.id,
        "selected": row.selected,
        "approved": row.selected and row.approved,
        "edit": json.dumps(row.model_dump(include=set(review.EDIT_FIELDS))),
    }
    if decision.action == "add":
        if row.id:
            raise HTTPException(422, "A new row must not have an ID.")
        params["id"] = await db.scalar(
            text("""INSERT INTO clinic.import_rows
          (job_id,establishment_id,position,source,edit,approved,selected)
          SELECT :job,:tenant,count(*)+1,'{"source_text":"Manually added"}',CAST(:edit AS jsonb),:approved,:selected
          FROM clinic.import_rows WHERE job_id=:job HAVING count(*)<1000 RETURNING id"""),
            params | {"tenant": job["establishment_id"]},
        )
        if not params["id"]:
            raise HTTPException(422, "Maximum 1,000 rows per import.")
    elif not await db.scalar(
        text("""UPDATE clinic.import_rows SET edit=CAST(:edit AS jsonb),
          selected=:selected,approved=:approved WHERE job_id=:job AND id=:id RETURNING id"""),
        params,
    ):
        raise HTTPException(404, "Row not found.")
    if params["approved"]:
        rows, _ = await review.staging(db, job)
        target = next(r for r in rows if r.id == params["id"])
        if not target.approved:
            raise HTTPException(
                422,
                "Check the code, duplicate rows, clinical abbreviations, translations and price bounds.",
            )


@router.patch("/{job_id}")
async def decide(job_id: UUID, decision: Decision, db: Db, tenant: TariffManager) -> JobRef:
    job = await job_record(db, tenant, job_id, lock=True)
    state = job["status"]
    if job["review_revision"] != decision.review_revision or state in ("cancelled", "applied"):
        raise HTTPException(409, "Review changed. Reload the import.")
    action = decision.action
    args = {"id": job_id}
    if action == "cancel":
        state = "cancelled"
    elif (action, state) in {("map", "mapping"), ("retry", "failed")}:
        if not settings.tariff_imports_enabled:
            raise HTTPException(503, "Imports are paused.")
        mapping = decision.mapping if action == "map" else job["mapping"]
        if action == "map" and (
            not mapping
            or not set(mapping) <= set(review.EDIT_FIELDS)
            or not set(mapping.values()) <= set(job["headers"]["columns"])
            or len(set(mapping.values())) != len(mapping)
        ):
            raise HTTPException(422, "Choose distinct spreadsheet columns.")
        if action == "map":
            choices = (job["mapping"] or {}).get("sheets", {})
            sheet = job["headers"]["sheet"]
            if sheet in choices:
                await reserve(db, tenant)
            mapping = {"sheets": choices | {sheet: mapping}}
        else:
            await reserve(db, tenant)
        await db.execute(
            text("""UPDATE clinic.tariff_jobs SET mapping=CAST(:mapping AS jsonb),
          error=NULL,attempts=0,available_at=now() WHERE id=:id"""),
            args | {"mapping": json.dumps(mapping)},
        )
        state = "queued"
    elif state != "review":
        raise HTTPException(409, "This action is unavailable for the current job status.")
    elif action == "refresh":
        draft = await lock_draft(db, tenant)
        await db.execute(
            text(
                """UPDATE clinic.tariff_jobs SET version_id=:version,revision=:revision WHERE id=:id"""
            ),
            args | {"version": draft.id, "revision": draft.revision},
        )
        await db.execute(
            text("UPDATE clinic.import_rows SET approved=false WHERE job_id=:id AND approved"), args
        )
    elif action == "approve":
        rows, _ = await review.staging(db, job)
        approvals = [
            {
                "row": r.id,
                "job": job_id,
                "edit": json.dumps(r.model_dump(include=set(review.EDIT_FIELDS))),
            }
            for r in rows
            if r.eligible
        ]
        if approvals:
            await db.execute(
                text("""UPDATE clinic.import_rows SET approved=true,edit=CAST(:edit AS jsonb)
            WHERE id=:row AND job_id=:job"""),
                approvals,
            )
    elif action in ("add", "save"):
        await save_edit(db, job, decision)
    else:
        raise HTTPException(409, "Action not available.")
    await db.execute(
        text("""UPDATE clinic.tariff_jobs SET status=:status,review_revision=review_revision+1,
          lease=NULL WHERE id=:id"""),
        args | {"status": state},
    )
    return JobRef(job_id=job_id, status=state)


@router.post("/{job_id}/apply")
async def apply(job_id: UUID, expected: Apply, db: Db, tenant: TariffManager) -> dict[str, int]:
    job = await job_record(db, tenant, job_id, lock=True)
    if (expected.draft_id, expected.revision, expected.review_revision) != (
        job["version_id"],
        job["revision"],
        job["review_revision"],
    ):
        raise HTTPException(409, "Review changed. Reload before applying.")
    if job["status"] == "applied":
        return job["result"]
    draft = await lock_draft(db, tenant)
    if job["status"] != "review" or (draft.id, draft.revision) != (
        expected.draft_id,
        expected.revision,
    ):
        raise HTTPException(409, "Draft changed. Compare the latest rates and review again.")
    rows, existing = await review.staging(db, job)
    counts = review.counts(rows)
    if not counts["selected"] or counts["unresolved"]:
        raise HTTPException(422, "Confirm all selected rates and resolve outstanding issues.")
    old = {item.code: item for item in existing}
    for row in rows:
        if row.action not in ("add", "update"):
            continue
        attrs = review.columns(row.model_dump(), old.get(row.code))
        if row.action == "update":
            assign(old[row.code], attrs)
        else:
            db.add(TariffItem(establishment_id=tenant, version_id=draft.id, **attrs))
    await db.flush()
    await db.refresh(draft)
    result = counts | {"revision": draft.revision}
    await db.execute(
        text("""UPDATE clinic.tariff_jobs SET status='applied',result=CAST(:result AS jsonb)
       WHERE id=:id"""),
        {"result": json.dumps(result), "id": job_id},
    )
    return result
