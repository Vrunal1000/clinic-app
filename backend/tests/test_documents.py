import asyncio
from datetime import UTC, datetime, timedelta
from io import BytesIO
from urllib.parse import urlsplit
from uuid import UUID, uuid4

import asyncpg
import pytest
from botocore.exceptions import ClientError
from PIL import Image
from pypdf import PdfWriter
from pypdf.actions import JavaScript
from sqlalchemy.ext.asyncio import create_async_engine

from app.core.security import subject, token_for
from app.services import storage
from app.services.certificate_preview import preview


def pdf(*, pages=1, script=False, encrypted=False):
    writer = PdfWriter()
    for _ in range(pages):
        writer.add_blank_page(width=100, height=120)
    if script:
        writer.add_open_action(JavaScript("app.alert('test')"))
    if encrypted:
        writer.encrypt("secret")
    buffer = BytesIO()
    writer.write(buffer)
    return buffer.getvalue()


def photo(fmt="PNG", size=(40, 20)):
    out = BytesIO()
    Image.new("RGB", size, "white").save(out, fmt)
    return out.getvalue()


@pytest.mark.parametrize(
    "data",
    [
        b"%PDF-garbage",
        pdf(script=True),
        pdf(encrypted=True),
        pdf(pages=11),
        photo(size=(16001, 1)),
        photo()[:-20],
        photo("JPEG")[:-20],
    ],
)
def test_reject_invalid_or_active_certificates(data):
    with pytest.raises(ValueError):
        preview(data)


@pytest.fixture
async def db(database):
    conn = await asyncpg.connect(database[1].replace("postgresql+asyncpg:", "postgresql:"))
    try:
        yield conn
    finally:
        await conn.close()


class Bucket(dict):
    def put_object(self, **params):
        assert params["CacheControl"] == "private, no-store"
        self[params["Key"]] = params["Body"]

    def get_object(self, **params):
        if params["Key"] not in self:
            raise ClientError({"Error": {"Code": "NoSuchKey"}}, "GetObject")
        return {"Body": BytesIO(self[params["Key"]])}

    def delete_object(self, **params):
        self.pop(params["Key"], None)


@pytest.fixture
def bucket(monkeypatch):
    objects = Bucket()
    monkeypatch.setattr(storage, "client", lambda: objects)
    return objects


async def clinic(db):
    slug = uuid4().hex
    tenant = await db.fetchval(
        """INSERT INTO establishments(slug,name_en,facility_type,medicine_system,is_published,
               registration_status,registration_number,registration_valid_until,custom_domain)
           VALUES ($1,'Clinic','clinic','allopathy',true,'permanent','A1','2035-01-01',$2)
           RETURNING id""",
        slug,
        f"{slug}.example.test",
    )
    return tenant, {"host": f"{slug}.localhost", "slug": slug}


async def login(db, tenant, role="clinic_owner"):
    user = await db.fetchval(
        """INSERT INTO users(email,hashed_password,full_name,role,establishment_id)
           VALUES ($1,'unused','Test',$2,$3) RETURNING id""",
        f"{uuid4()}@example.test",
        role,
        tenant,
    )
    return {"Authorization": f"Bearer {token_for(user).access_token}"}


async def upload(client, headers, data, mime="image/png"):
    return await client.put("certificate", headers=headers, files={"file": ("scan", data, mime)})


async def test_certificate_lifecycle(client, db, bucket, monkeypatch):
    tenant, site = await clinic(db)
    other, second = await clinic(db)
    owner = await login(db, tenant)
    url = "public/certificate"
    assert (await client.get("certificate")).status_code == 401
    for role in ("staff", "clinic_admin"):
        auth = await login(db, tenant, role)
        assert (await client.get("certificate", headers=auth)).status_code == 403
        assert (await upload(client, auth, photo())).status_code == 403
        assert (await client.delete("certificate", headers=auth)).status_code == 403
    await db.execute(
        "UPDATE establishments SET certificate_file_url='https://example.test/old' WHERE id=$1",
        tenant,
    )
    assert (await client.get("certificate", headers=owner)).json() == {
        "content_type": None,
        "needs_reupload": True,
    }
    assert (await client.get(url, params=site)).status_code == 404
    assert (await upload(client, owner, b"<html>")).status_code == 422
    assert (await upload(client, owner, b"x" * (storage.MAX_UPLOAD + 1))).status_code == 422
    assert (await upload(client, owner, photo(), "image/jpeg")).status_code == 422
    assert not bucket
    original = pdf(pages=2)
    result = await upload(client, owner, original, "application/pdf")
    assert result.status_code == 200, result.text
    assert result.json() == {"content_type": "application/pdf", "needs_reupload": False}
    assert len(bucket) == 2 and all(k.startswith(f"certificates/{tenant}/") for k in bucket)
    other_owner = await login(db, other)
    assert (await client.get("certificate", headers=other_owner)).json()["content_type"] is None
    for actor, account, count in (
        (owner, tenant, 1),
        (other_owner, other, 0),
        (await login(db, tenant, "staff"), tenant, 0),
    ):
        async with db.transaction():
            await db.execute("SET LOCAL ROLE clinic_runtime")
            await db.execute(
                "SELECT set_config('app.user_id',$1,true),set_config('app.tenant_id',$2,true)",
                str(subject(actor["Authorization"].split()[1])),
                str(account),
            )
            assert (
                await db.fetchval(
                    "SELECT count(*) FROM clinic.certificates WHERE establishment_id=$1", tenant
                )
                == count
            )
    alias = site | {"host": f"{site['slug']}.example.test"}
    for bad in (second, site | {"slug": second["slug"]}, alias):
        assert (await client.get(url, params=bad)).status_code == 404
    await db.execute("UPDATE establishments SET domain_verified_at=now() WHERE id=$1", tenant)
    raw = await client.get(url, params=alias)
    assert raw.content == original and raw.headers["content-disposition"].startswith("inline")
    assert "no-store" in raw.headers["cache-control"]
    image = await client.get(url, params=site | {"preview": True})
    assert image.headers["content-type"] == "image/jpeg"
    assert Image.open(BytesIO(image.content)).size == (200, 240)
    with monkeypatch.context() as patch:

        def fail_write(**params):
            raise OSError("storage failure")

        patch.setattr(bucket, "put_object", fail_write)
        assert (await upload(client, owner, photo())).status_code == 503
    assert (await client.get(url, params=site)).content == original
    assert (await upload(client, owner, photo())).is_success
    assert original not in bucket.values()
    download = await client.get(url, params=site | {"download": True})
    assert download.content == photo()
    assert download.headers["content-disposition"].startswith("attachment")
    await db.execute("UPDATE establishments SET is_published=false WHERE id=$1", tenant)
    assert (await client.get(url, params=site)).status_code == 404
    await db.execute("UPDATE establishments SET is_published=true WHERE id=$1", tenant)
    await db.execute("UPDATE establishments SET registration_number='A2' WHERE id=$1", tenant)
    await db.execute("UPDATE establishments SET registration_number='A1' WHERE id=$1", tenant)
    assert (await client.get(url, params=site)).status_code == 404
    for issued in ("2025-01-01", "2026-01-01"):
        await db.execute(
            "UPDATE establishments SET registration_issued_on=$2::text::date WHERE id=$1",
            tenant,
            issued,
        )
        assert (await client.get(url, params=site)).status_code == 404
        assert (await client.get("certificate", headers=owner)).json()["needs_reupload"]
        assert (await upload(client, owner, photo("JPEG"), "image/jpeg")).is_success
    assert (await client.delete("certificate", headers=owner)).status_code == 204
    assert (await client.get(url, params=site)).status_code == 404
    assert not bucket
    await db.execute(
        """UPDATE establishments SET registration_status='applied',registration_issued_on=NULL,
           registration_valid_until=NULL WHERE id=$1""",
        tenant,
    )
    assert (await upload(client, owner, photo())).status_code == 409


async def test_public_rate_card_uses_only_current_worker_artifact(
    database, client, db, bucket, monkeypatch
):
    from app import worker
    from app.services import poster

    tenant, site = await clinic(db)
    owner = await login(db, tenant)
    url = "public/rate-card"
    params = site | {"version": 1}
    assert (await client.get(url, params=params)).status_code == 404
    for code in ("ABC", "XYZ"):
        item = await client.post(
            "tariff-items",
            headers=owner,
            json={
                "category": "consultation",
                "code": code,
                "name_en": "Checkup",
                "name_mr": "तपासणी",
                "name_hi": "जाँच",
                "standard_rate_inr": "123.05",
                "min_rate_inr": "100",
            },
        )
        assert item.is_success, item.text
    draft = await db.fetchrow(
        "SELECT id,revision FROM tariff_versions WHERE establishment_id=$1 AND status='draft'",
        tenant,
    )
    publication = await client.post(
        "tariff-versions/publish",
        headers=owner,
        json={"draft_id": str(draft["id"]), "revision": draft["revision"]},
    )
    assert publication.is_success, publication.text
    private = await client.post(
        "documents", headers=owner, json={"kind": "poster_rates", "format": "a3"}
    )
    assert private.status_code == 202, private.text
    private_id = private.json()["id"]
    assert await db.fetchval(
        """SELECT source->>'version'='1' AND source->'rates'->0->>'standard_rate_paise'='12305'
            AND NOT (source->'rates'->0 ? 'min_rate_paise')
            FROM clinic.poster_jobs WHERE id=$1""",
        private_id,
    )
    from app.core.config import settings

    with monkeypatch.context() as patch:
        patch.setattr(settings, "root_domain", "changed.example.test")
        changed = await client.get(f"documents/{private_id}", headers=owner)
        assert changed.json()["status"] == "failed"
        updated = await client.post(
            "documents", headers=owner, json={"kind": "poster_rates", "format": "a3"}
        )
        assert updated.json()["id"] != private_id
    restored = await client.post(
        "documents", headers=owner, json={"kind": "poster_rates", "format": "a3"}
    )
    private_id = restored.json()["id"]
    assert restored.json()["status"] == "queued"
    assert (await client.get(url, params=params | {"version": 2})).status_code == 409
    assert (await client.get(url, params=params | {"slug": "other"})).status_code == 404
    assert (await client.get(url, params=params)).status_code == 503
    rendered = []
    document = pdf()

    def render(profile, rows, version, published, link):
        rendered.append((profile, rows, version, published, link))
        return document

    monkeypatch.setattr(poster, "render_poster", render)
    engine = create_async_engine(database[0])
    try:
        for name in ("Clinic", "Updated"):
            await db.execute(
                """UPDATE clinic.tariff_jobs SET available_at='2000-01-01'
                   WHERE establishment_id=$1 AND kind='poster'""",
                tenant,
            )
            assert await worker.run_once(engine, "poster")
            profile, rows, version, published, link = rendered[-1]
            assert profile["name_en"] == name and version == 1 and published
            assert [r["code"] for r in rows] == ["ABC", "XYZ"]
            assert all(
                r["standard_rate_paise"] == 12305 and "min_rate_paise" not in r for r in rows
            )
            assert site["host"] in link
            for _ in range(2):
                result = await client.get(url, params=params | {"filter": "ABC"})
                assert result.content == document, result.text
                assert result.headers["content-disposition"].startswith("attachment")
            if name == "Clinic":
                await db.execute("UPDATE establishments SET name_en='Updated' WHERE id=$1", tenant)
                assert (await client.get(url, params=params)).status_code == 503
        assert len(rendered) == 2
        stale = await client.get(f"documents/{private_id}", headers=owner)
        assert stale.json()["status"] == "failed"
        draft = await db.fetchrow(
            "SELECT id,revision FROM tariff_versions WHERE establishment_id=$1 AND status='draft'",
            tenant,
        )
        publication = await client.post(
            "tariff-versions/publish",
            headers=owner,
            json={"draft_id": str(draft["id"]), "revision": draft["revision"]},
        )
        assert publication.is_success, publication.text
        assert (await client.get(url, params=params)).status_code == 409
        assert (await client.get(url, params=params | {"version": 2})).status_code == 503
        await db.execute("UPDATE establishments SET is_active=false WHERE id=$1", tenant)
        assert (await client.get(url, params=params)).status_code == 404
    finally:
        await engine.dispose()


async def test_private_poster_lifecycle(database, client, db, bucket, monkeypatch):
    from app import worker
    from app.api.v1.posters import _ticket
    from app.services import poster

    tenant, site = await clinic(db)
    owner = await login(db, tenant)
    admin = await login(db, tenant, "clinic_admin")
    staff = await login(db, tenant, "staff")
    other = await login(db, (await clinic(db))[0])
    request = {"kind": "poster_doctors", "format": "a3"}

    async def create(auth, **changes):
        return await client.post("documents", headers=auth, json=request | changes)

    assert (await create({})).status_code == 401
    assert (await create(staff)).status_code == 403
    assert (await create(owner, format="thermal")).status_code == 422
    assert (await create(owner, tenant=str(tenant))).status_code == 422
    assert (await create(owner, kind="poster_rates")).status_code == 409
    assert (await create(owner)).status_code == 409
    await db.execute(
        """INSERT INTO practitioners(establishment_id,full_name,qualifications,council_name,
             council_reg_number,is_active) VALUES ($1,'Doc','MBBS','Council','A1',true),
             ($1,'Retired','MD','Council','B1',false)""",
        tenant,
    )
    first, duplicate = await asyncio.gather(create(owner), create(admin))
    assert first.status_code == duplicate.status_code == 202, first.text
    assert first.json() == duplicate.json()
    assert first.json()["status"] == "queued"
    path = "documents/" + first.json()["id"]
    assert (await client.get(path, headers=other)).status_code == 404
    assert (await client.get(path, headers=staff)).status_code == 403
    assert (await client.get(path, headers=admin)).json()["status"] == "queued"
    document = pdf()
    calls = []

    def render(kind, paper, source, url):
        calls.append((kind, paper, source, url))
        return document

    monkeypatch.setattr(poster, "render_document", render)
    engine = create_async_engine(database[0])
    try:
        assert await worker.run_once(engine, "document")
        assert not await worker.run_once(engine, "document")
    finally:
        await engine.dispose()
    [(kind, paper, source, url)] = calls
    assert (kind, paper) == ("poster_doctors", "a3")
    assert [d["full_name"] for d in source["doctors"]] == ["Doc"]
    assert source["clinic"]["slug"] == site["slug"]
    ready = (await client.get(path, headers=admin)).json()
    assert ready["status"] == "ready" and "key" not in ready
    link = ready["download_url"]
    assert link.startswith(f"/api/v1/{path}/download?")
    link = f"http://test{link}"
    assert (await client.get(link, headers=other)).status_code == 404
    assert (await client.get(link, headers=staff)).status_code == 403
    assert (await client.get(link, headers=owner)).status_code == 403
    download = await client.get(link, headers=admin)
    assert download.content == document and download.headers["content-type"] == "application/pdf"
    assert "attachment" in download.headers["content-disposition"]
    actor = subject(admin["Authorization"].split()[1])
    expired = _ticket(UUID(ready["id"]), actor, datetime.now(UTC) - timedelta(seconds=301))
    for ticket in (expired, "bad"):
        invalid = "http://test" + urlsplit(link).path + "?ticket=" + ticket
        assert (await client.get(invalid, headers=admin)).status_code == 403
    await db.execute(
        "UPDATE clinic.poster_jobs SET created_at=now()-interval '24 hours 1 minute' WHERE id=$1",
        ready["id"],
    )
    replacement = await create(owner)
    assert replacement.json()["id"] != ready["id"]
    assert (await client.get(link, headers=admin)).content == document
    await db.execute("UPDATE practitioners SET full_name='New' WHERE establishment_id=$1", tenant)
    assert (await client.get(link, headers=admin)).status_code == 409
    assert (await client.get(path, headers=owner)).json()["status"] == "failed"
    assert (await create(owner)).json()["id"] != replacement.json()["id"]
    await db.execute("UPDATE establishments SET is_active=false WHERE id=$1", tenant)


async def test_rights_lease_recovery_and_stale_completion(client, db):
    tenant, _ = await clinic(db)
    owner = await login(db, tenant)
    body = {"kind": "poster_rights", "format": "a4"}
    result = await client.post("documents", headers=owner, json=body)
    assert result.status_code == 202, result.text
    job_id = result.json()["id"]
    claim = "SELECT clinic.claim_document() ->> 'lease'"
    lease = await db.fetchval(claim)
    assert lease and not await db.fetchval(claim)
    await db.execute("UPDATE clinic.poster_jobs SET available_at=now() WHERE id=$1", job_id)
    second = await db.fetchval(claim)
    assert second and second != lease
    finish = "SELECT clinic.finish_document($1,$2,true)"
    assert not await db.fetchval(finish, job_id, lease)
    await db.execute("UPDATE establishments SET name_en='Updated' WHERE id=$1", tenant)
    assert not await db.fetchval(finish, job_id, second)
    status = await client.get(f"documents/{job_id}", headers=owner)
    assert status.json()["status"] == "failed" and not status.json().get("download_url")


@pytest.mark.parametrize("timeout", [False, True])
async def test_failed_document_stops_retrying_after_three_attempts(client, db, timeout):
    tenant, _ = await clinic(db)
    owner = await login(db, tenant)
    body = {"kind": "poster_rights", "format": "a3"}
    result = await client.post("documents", headers=owner, json=body)
    job_id = result.json()["id"]
    for _ in range(3):
        await db.execute("UPDATE clinic.poster_jobs SET available_at=now() WHERE id=$1", job_id)
        lease = await db.fetchval("SELECT clinic.claim_document() ->> 'lease'")
        assert lease
        if not timeout:
            assert await db.fetchval("SELECT clinic.finish_document($1,$2,false)", job_id, lease)
    if timeout:
        await db.execute("UPDATE clinic.poster_jobs SET available_at=now() WHERE id=$1", job_id)
        assert not await db.fetchval("SELECT clinic.claim_document()")
    status = await client.get(f"documents/{job_id}", headers=owner)
    assert status.json() == {"id": job_id, "status": "failed"}
    assert (await client.post("documents", headers=owner, json=body)).json() == status.json()
    await db.execute("UPDATE clinic.poster_jobs SET available_at=now() WHERE id=$1", job_id)
    assert not await db.fetchval("SELECT clinic.claim_document()")
    retry = await client.post("documents", headers=owner, json=body)
    assert retry.json()["id"] != job_id
    await db.execute("UPDATE establishments SET is_active=false WHERE id=$1", tenant)


async def test_missing_poster_requeues_but_transient_storage_error_does_not(
    client, db, bucket, monkeypatch
):
    tenant, _ = await clinic(db)
    owner = await login(db, tenant)
    body = {"kind": "poster_rights", "format": "a4"}
    job_id = (await client.post("documents", headers=owner, json=body)).json()["id"]
    lease = await db.fetchval("SELECT clinic.claim_document() ->> 'lease'")
    assert await db.fetchval("SELECT clinic.finish_document($1,$2,true)", job_id, lease)
    path = f"documents/{job_id}"
    ready = (await client.get(path, headers=owner)).json()
    url = "http://test" + ready["download_url"]

    def offline(**kwargs):
        raise TimeoutError

    with monkeypatch.context() as patch:
        patch.setattr(bucket, "get_object", offline)
        assert (await client.get(url, headers=owner)).status_code == 503
        assert (await client.get(path, headers=owner)).json()["status"] == "ready"
    assert (await client.get(url, headers=owner)).status_code == 503
    assert (await client.get(path, headers=owner)).json()["status"] == "queued"
    await db.execute("UPDATE establishments SET is_active=false WHERE id=$1", tenant)


async def test_private_poster_rls_and_enqueue_permissions(client, db):
    tenant, _ = await clinic(db)
    other, _ = await clinic(db)
    owner = await login(db, tenant)
    body = {"kind": "poster_rights", "format": "a4"}
    job_id = (await client.post("documents", headers=owner, json=body)).json()["id"]
    assert await db.fetchval(
        """SELECT relrowsecurity AND relforcerowsecurity FROM pg_class
           WHERE oid='clinic.poster_jobs'::regclass"""
    )
    for actor, account, allowed in (
        (owner, tenant, True),
        (await login(db, tenant, "clinic_admin"), tenant, True),
        (await login(db, tenant, "staff"), tenant, False),
        (await login(db, other), other, False),
    ):
        async with db.transaction():
            await db.execute("SET LOCAL ROLE clinic_runtime")
            await db.execute(
                "SELECT set_config('app.user_id',$1,true),set_config('app.tenant_id',$2,true)",
                str(subject(actor["Authorization"].split()[1])),
                str(account),
            )
            visible = await db.fetchval("SELECT 1 FROM clinic.poster_jobs WHERE id=$1", job_id)
            assert bool(visible) is allowed
            if not allowed:
                with pytest.raises(asyncpg.InsufficientPrivilegeError):
                    async with db.transaction():
                        await db.fetchval(
                            "SELECT clinic.request_document($1,'poster_rights','a4','')", tenant
                        )
    await db.execute("UPDATE establishments SET is_active=false WHERE id=$1", tenant)
