from io import BytesIO
from uuid import uuid4

import asyncpg
import pytest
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
