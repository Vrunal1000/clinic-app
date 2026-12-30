import asyncio
from uuid import uuid4

import asyncpg
from sqlalchemy.ext.asyncio import create_async_engine

BASE = "ai/parse-tariffs"
CSV = """code,category,name_en,name_mr,name_hi,price_text
LAB,investigation,CBC,CBC रक्त तपासणी,CBC खून की जाँच,125.05
"""


async def provision(database):
    from app.core.security import token_for

    conn = await asyncpg.connect(database[1].replace("postgresql+asyncpg:", "postgresql:"))
    try:
        tenant = await conn.fetchval(
            """INSERT INTO establishments(slug,name_en,facility_type,medicine_system)
            VALUES ($1,'Test','clinic','allopathy') RETURNING id""",
            uuid4().hex,
        )
        uid = await conn.fetchval(
            """INSERT INTO users(email,hashed_password,full_name,role,establishment_id)
            VALUES ($1,'unused','Test','clinic_owner',$2) RETURNING id""",
            f"{tenant}@example.test",
            tenant,
        )
        return {"Authorization": f"Bearer {token_for(uid).access_token}"}
    finally:
        await conn.close()


async def upload(client, auth, content=CSV):
    return await client.post(BASE, headers=auth, files={"file": ("test.csv", content, "text/csv")})


async def test_import_boundary(client, database):
    assert (await upload(client, {})).status_code == 401
    owner = await provision(database)
    assert (await client.get(BASE, headers=owner)).status_code == 200
    assert (await upload(client, owner, "")).status_code == 422


async def test_review_and_publish(client, database, monkeypatch):
    from app import worker
    from app.services import storage

    objects = {}
    monkeypatch.setattr(storage, "put", lambda key, data, *args: objects.update({key: data}))
    monkeypatch.setattr(storage, "get", objects.__getitem__)
    auth = await provision(database)
    auth["Idempotency-Key"] = str(uuid4())
    first = await upload(client, auth)
    assert first.status_code == 202, first.text
    job = first.json()["job_id"]
    path = f"{BASE}/{job}"
    assert (await upload(client, auth)).json()["job_id"] == job
    assert (await upload(client, auth, CSV + "x")).status_code == 409
    assert (await client.get(path, headers=await provision(database))).status_code == 404
    engine = create_async_engine(database[0])
    try:
        await worker.run_once(engine, "import")
        view = (await client.get(path, headers=auth)).json()
        assert view["status"] == "review", view
        assert view["rows"][0]["code"] == "LAB"
        approve = {"action": "approve", "review_revision": view["review_revision"]}
        assert (await client.patch(path, headers=auth, json=approve)).is_success
        assert (await client.patch(path, headers=auth, json=approve)).status_code == 409
        view = (await client.get(path, headers=auth)).json()
        ref = {key: view[key] for key in ("draft_id", "revision", "review_revision")}
        results = await asyncio.gather(
            *[client.post(path + "/apply", headers=auth, json=ref) for _ in range(2)]
        )
        assert all(r.is_success for r in results), [r.text for r in results]
        assert results[0].json() == results[1].json()
        info = (await client.get(BASE, headers=auth)).json()
        assert info["live_version"] is None
        assert info["changes"][0]["after"]["standard_rate_inr"] == "125.05"
        version = {key: info[key] for key in ("draft_id", "revision")}
        result = await client.post("tariff-versions/publish", headers=auth, json=version)
        assert result.status_code == 200, result.text
        info = (await client.get(BASE, headers=auth)).json()
        assert not info["website_live"] and not info["changes"]
        assert info["poster"]["status"] == "queued"
        assert info["poster"]["version"] == info["live_version"] == 1
        activation = BASE + "/activate"
        assert (await client.post(activation, headers=auth, json={"version": 2})).status_code == 409
        assert not (await client.get(BASE, headers=auth)).json()["website_live"]
        assert (await client.post(activation, headers=auth, json={"version": 1})).is_success
        assert (await client.get(BASE, headers=auth)).json()["website_live"]
    finally:
        await engine.dispose()


async def test_visual_source_is_tenant_scoped(client, database, monkeypatch):
    from app import worker
    from app.services import storage

    objects = {}
    monkeypatch.setattr(storage, "put", lambda key, data, *args: objects.update({key: data}))
    monkeypatch.setattr(storage, "get", objects.__getitem__)
    auth = await provision(database)
    job = (await upload(client, auth)).json()["job_id"]
    path = f"{BASE}/{job}/source?page=1"
    assert (await client.get(path, headers=auth)).status_code == 404
    row = dict(
        source_text="Visit 50",
        source_page=1,
        code="OP",
        category="consultation",
        name_en="Visit",
        name_mr="भेट",
        name_hi="परामर्श",
        price_text="50",
        flags=["verify_price"],
        translated=[],
        transliteration_mr="भेट",
        transliteration_hi="",
        confidence=0.98,
    )
    monkeypatch.setattr(worker, "perform", lambda *_: ("review", None, [row]))
    engine = create_async_engine(database[0])
    try:
        assert await worker.run_once(engine, "import")
    finally:
        await engine.dispose()
    objects[next(iter(objects)) + ".page-1.jpg"] = b"\xff\xd8\xff"
    assert (await client.get(path, headers=await provision(database))).status_code == 404
    preview = await client.get(path, headers=auth)
    assert preview.status_code == 200 and preview.headers["content-type"] == "image/jpeg"
    view = (await client.get(f"{BASE}/{job}", headers=auth)).json()
    assert view["rows"][0]["transliteration_mr"] == "भेट"
    assert view["counts"]["eligible"] == 0


def test_edited_scan_still_requires_confirmation():
    from app.services.review import evaluate

    fields = {
        "code": "X",
        "name_en": "ECG",
        "name_mr": "ECG तपासणी",
        "name_hi": "ECG जाँच",
        "price_text": "150",
        "category": "investigation",
    }
    record = {
        "id": uuid4(),
        "source": fields | {"flags": ["verify_price"], "source_text": "ECG 150"},
        "edit": fields,
        "selected": True,
        "approved": False,
    }
    (row,) = evaluate([record], [])
    assert not row.eligible
    assert "verify_price" in row.flags


async def test_recovery_cancel_and_expiry(client, database, monkeypatch):
    from app.core.config import settings
    from app.services import storage

    monkeypatch.setattr(storage, "put", lambda *_: None)
    monkeypatch.setattr(settings, "tariff_daily_limit", 1)
    owner = await provision(database)
    job = (await upload(client, owner)).json()["job_id"]
    assert (await upload(client, owner)).status_code == 429
    path = f"{BASE}/{job}"
    conn = await asyncpg.connect(database[1].replace("postgresql+asyncpg:", "postgresql:"))
    try:
        import json

        async def claim():
            return json.loads(await conn.fetchval("SELECT clinic.claim_job('import')"))

        a = await claim()
        assert a["id"] == job
        await conn.execute("UPDATE clinic.tariff_jobs SET available_at=now() WHERE id=$1", job)
        b = await claim()
        assert b["id"] == job and b["lease"] != a["lease"]
        finish = "SELECT clinic.finish_job($1,$2,'failed','TEST','null')"
        assert not await conn.fetchval(finish, job, a["lease"])
        cancel = {"action": "cancel", "review_revision": 0}
        assert (await client.patch(path, headers=owner, json=cancel)).is_success
        assert not await conn.fetchval(finish, job, b["lease"])
        await conn.execute(
            "UPDATE clinic.tariff_jobs SET created_at=now()-interval '7 days' WHERE id=$1", job
        )
        await conn.execute("SELECT clinic.expire_imports()")
        assert not await conn.fetchval("SELECT 1 FROM clinic.tariff_jobs WHERE id=$1", job)
    finally:
        await conn.close()


async def test_stale_apply_and_replacement_require_new_review(client, database, monkeypatch):
    from app import worker
    from app.services import storage

    monkeypatch.setattr(storage, "put", lambda *_: None)
    monkeypatch.setattr(storage, "get", lambda _: CSV.encode())
    owner = await provision(database)
    job = (await upload(client, owner)).json()["job_id"]
    path = f"{BASE}/{job}"
    engine = create_async_engine(database[0])
    try:
        assert await worker.run_once(engine, "import")
    finally:
        await engine.dispose()

    async def view():
        return (await client.get(path, headers=owner)).json()

    async def decide(action, **kwargs):
        revision = (await view())["review_revision"]
        response = await client.patch(
            path, headers=owner, json={"action": action, "review_revision": revision, **kwargs}
        )
        assert response.is_success, response.text

    async def apply():
        state = await view()
        ref = {k: state[k] for k in ("draft_id", "revision", "review_revision")}
        return await client.post(path + "/apply", headers=owner, json=ref)

    await decide("approve")
    original = {
        "code": "LAB",
        "name_en": "CBC",
        "name_mr": "CBC",
        "name_hi": "CBC",
        "category": "investigation",
        "standard_rate_inr": "100.00",
        "description_en": "Includes collection",
        "max_rate_inr": "130",
    }
    saved = (await client.post("tariff-items", headers=owner, json=original)).json()
    assert (await apply()).status_code == 409
    await decide("refresh")
    await decide("approve")
    assert (await apply()).status_code == 422
    row = (await view())["rows"][0]
    assert row["action"] == "update" and not row["approved"]
    editable = {
        k: row[k]
        for k in (
            "id",
            "code",
            "category",
            "name_en",
            "name_hi",
            "name_mr",
            "price_text",
            "selected",
        )
    }
    await decide("save", row=editable | {"approved": True})
    assert (await apply()).json()["updated"] == 1
    item = (await client.get(f"tariff-items/{saved['id']}", headers=owner)).json()
    assert item["standard_rate_inr"] == "125.05"
    assert item["description_en"] == original["description_en"]
    assert item["max_rate_inr"] == saved["max_rate_inr"]
