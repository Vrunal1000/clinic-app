import asyncio
from uuid import uuid4

import asyncpg
import pytest


async def login(client, email, password):
    result = await client.post("auth/login", json={"email": email, "password": password})
    assert result.status_code == 200, result.text
    return {"Authorization": "Bearer " + result.json()["access_token"]}


@pytest.fixture
async def demo(database):
    from scripts.seed_demo import seed

    password = "Test!" + uuid4().hex
    for _ in range(2):
        await seed(database[1], password)
    return password


@pytest.fixture
async def db(database):
    conn = await asyncpg.connect(database[1].replace("postgresql+asyncpg:", "postgresql:"))
    try:
        yield conn
    finally:
        await conn.close()


async def draft_state(db, tenant):
    row = await db.fetchrow(
        """SELECT id,revision FROM tariff_versions
           WHERE establishment_id=$1 AND status='draft'""",
        tenant,
    )
    return {"draft_id": str(row["id"]), "revision": row["revision"]}


async def test_public(client, demo):
    async def resolve(host):
        return await client.get("public/establishments/resolve", params={"host": host})

    result = await resolve("Dr-Deshmukh.localhost:3000")
    assert result.status_code == 200, result.text
    site = result.json()
    assert site == (await resolve("deshmukh.example.test")).json()
    assert len(site["practitioners"]) == 2 and len(site["tariffs"]) == 15
    assert site["compliance"]["translations_complete"]
    for row in site["tariffs"]:
        assert all(
            row["name_" + lang] and row["description_" + lang] for lang in ("en", "mr", "hi")
        )
        assert "min_rate_inr" not in row and "max_rate_inr" not in row
    assert site["tariff_version"] == 1
    for field in ("domain_token", "subscription_tier", "patient_name", "hashed_password"):
        assert field not in result.text
    for host in ("app.localhost", "unknown.localhost", "dr-deshmukh.localhost.other"):
        assert (await resolve(host)).status_code == 404


async def test_tenant_scopes(client, demo, db):
    assert (await client.get("practitioners")).status_code == 401
    owner = await login(client, "owner@deshmukh.test", demo)
    staff = await login(client, "staff@deshmukh.test", demo)
    platform = await login(client, "admin@platform.test", demo)
    assert (await client.get("practitioners", headers=platform)).status_code == 403
    assert (await client.post("tariff-versions/publish", headers=staff)).status_code == 403
    info = (await client.get("auth/me", headers=staff)).json()
    assert "hashed_password" not in info
    clinic_id = info["establishment_id"]
    assert (
        await client.patch("establishments/" + clinic_id, headers=owner, json={"is_active": False})
    ).status_code == 403
    other = {
        "slug": "second-clinic",
        "name_en": "Second Clinic",
        "facility_type": "polyclinic",
        "medicine_system": "allopathy",
        "owner_email": "owner@second.test",
        "owner_password": demo,
        "owner_name": "Second Owner",
    }
    result = await client.post("establishments", headers=platform, json=other)
    assert result.status_code == 201, result.text
    other_id = result.json()["id"]
    second = await login(client, other["owner_email"], demo)
    assert (
        await client.patch(
            "tariff-admin", headers=second, json={"email": info["email"], "enabled": True}
        )
    ).status_code == 404
    assert (await client.get("establishments/" + other_id, headers=owner)).status_code == 404
    doctors = (await client.get("practitioners", headers=staff)).json()["items"]
    rates = (await client.get("tariff-items", headers=owner)).json()["items"]
    for path, row in (("practitioners", doctors[0]), ("tariff-items", rates[0])):
        resource = path + "/" + row["id"]
        assert (await client.get(path, headers=second)).json()["items"] == []
        assert (await client.get(resource, headers=second)).status_code == 404
        assert (
            await client.patch(resource, headers=second, json={"is_active": False})
        ).status_code == 404
        assert (await client.delete(resource, headers=second)).status_code == 404
        assert (await client.delete(resource, headers=staff)).status_code == 403
    item = {
        "category": "consultation",
        "name_en": "Visit",
        "code": "V",
        "standard_rate_inr": "500.00",
    }
    created = await client.post("tariff-items", headers=second, json=item)
    assert created.status_code == 201, created.text
    url = "tariff-versions/publish"
    assert (await client.post(url, headers=second)).status_code == 422
    first = await draft_state(db, other_id)
    assert first == {"draft_id": created.json()["version_id"], "revision": 1}
    result = await client.post(url, headers=second, json=first)
    assert result.status_code == 422 and result.json()["error"]["code"] == "TRANSLATION_MISSING"
    response = await client.patch(
        "tariff-items/" + created.json()["id"],
        headers=second,
        json={"name_mr": "भेट", "name_hi": "मुलाकात"},
    )
    assert response.status_code == 200, response.text
    current = await draft_state(db, other_id)
    assert current == first | {"revision": 2}
    for headers, state in ((second, first), (owner, current)):
        result = await client.post(url, headers=headers, json=state)
        assert result.status_code == 409 and "refresh" in result.text.lower()
    assert await draft_state(db, other_id) == current
    results = await asyncio.gather(
        *(client.post(url, headers=second, json=current) for _ in range(2))
    )
    assert [r.json() for r in results] == [{"version": 1}, {"version": 1}]
    assert (await client.post(url, headers=second, json=first)).status_code == 409
    next_draft = await draft_state(db, other_id)
    assert next_draft["draft_id"] != current["draft_id"]
    assert (await client.post(url, headers=second, json=next_draft)).json() == {"version": 2}
    assert (await client.post(url, headers=second, json=current)).json() == {"version": 1}
    assert (
        await db.fetchval(
            "SELECT max(version) FROM tariff_versions WHERE establishment_id=$1", other_id
        )
        == 3
    )
    assert (await client.delete("establishments/" + other_id, headers=platform)).status_code == 204
    assert (await client.get("practitioners", headers=second)).status_code == 401


async def test_tariff_admin_only_manages_rates(client, demo, db):
    owner = await login(client, "owner@deshmukh.test", demo)
    platform = await login(client, "admin@platform.test", demo)
    staff = await login(client, "staff@deshmukh.test", demo)
    me = (await client.get("auth/me", headers=staff)).json()
    tenant = me["establishment_id"]
    owner_id = (await client.get("auth/me", headers=owner)).json()["id"]
    change = {"email": me["email"].upper(), "enabled": True}
    for actor in (staff, platform):
        assert (await client.patch("tariff-admin", headers=actor, json=change)).status_code == 403
    for email in ("owner@deshmukh.test", "admin@platform.test"):
        assert (
            await client.patch("tariff-admin", headers=owner, json=change | {"email": email})
        ).status_code == 404
    try:
        for _ in range(2):
            result = await client.patch("tariff-admin", headers=owner, json=change)
            assert result.status_code == 200, result.text
        assert (await client.get("auth/me", headers=staff)).json()["role"] == "clinic_admin"
        assert (await client.patch("tariff-admin", headers=staff, json=change)).status_code == 403
        assert (
            await client.patch("establishments/" + tenant, headers=staff, json={"name_en": "Other"})
        ).status_code == 403
        assert (
            await client.delete("practitioners/" + str(uuid4()), headers=staff)
        ).status_code == 403
        before = await draft_state(db, tenant)
        item = {
            "code": "ADMIN",
            "category": "consultation",
            "name_en": "Temporary",
            "standard_rate_inr": "10.50",
        }
        created = await client.post("tariff-items", headers=staff, json=item)
        assert created.status_code == 201, created.text
        path = "tariff-items/" + created.json()["id"]
        assert (await client.post("tariff-items", headers=staff, json=item)).status_code == 409
        assert (await client.delete(path, headers=staff)).status_code == 204
        assert await draft_state(db, tenant) == before | {"revision": before["revision"] + 2}
    finally:
        result = await client.patch("tariff-admin", headers=owner, json=change | {"enabled": False})
    assert result.status_code == 200
    assert (await client.get("auth/me", headers=staff)).json()["role"] == "staff"
    assert (await client.delete(path, headers=staff)).status_code == 403
    assert (
        await db.fetchval(
            """SELECT count(*) FROM audit_log WHERE actor_id=$1 AND establishment_id=$2
           AND entity_id=$3 AND entity='users' AND action='UPDATE'""",
            owner_id,
            tenant,
            me["id"],
        )
        == 2
    )


async def test_domain_lifecycle_and_archival(client, demo, monkeypatch):
    from types import SimpleNamespace

    platform = await login(client, "admin@platform.test", demo)
    response = await client.post(
        "establishments",
        headers=platform,
        json={
            "slug": "domain-demo",
            "name_en": "Test",
            "facility_type": "clinic",
            "medicine_system": "allopathy",
            "owner_name": "Owner",
            "owner_email": "owner@domains.test",
            "owner_password": demo,
            "custom_domain": "Clinic.Example.test",
            "registration_status": "permanent",
            "registration_number": "DEMO",
            "registration_valid_until": "2020-01-01",
        },
    )
    assert response.status_code == 201, response.text
    path = "establishments/" + response.json()["id"]
    owner = await login(client, "owner@domains.test", demo)
    public = "public/establishments/resolve"
    alias = {"host": "clinic.example.test"}
    assert (await client.get(public, params={"host": "domain-demo.localhost"})).status_code == 404
    assert (
        await client.patch(path, headers=owner, json={"custom_domain": "app.localhost"})
    ).status_code == 422
    assert (await client.patch(path, headers=owner, json={"is_published": True})).status_code == 200
    assert (await client.get(public, params=alias)).status_code == 404
    challenge = (await client.get(path + "/domain-challenge", headers=owner)).json()

    async def txt(host, kind, **kwargs):
        assert host == challenge["name"] + "." and kind == "TXT"
        return [SimpleNamespace(strings=[challenge["value"].encode()])]

    monkeypatch.setattr("dns.asyncresolver.resolve", txt)
    assert (await client.post(path + "/verify-domain", headers=owner)).status_code == 200
    site = (await client.get(public, params=alias)).json()
    assert site["compliance"]["registration_status"] == "expired"
    doctor = {
        "full_name": "Demo",
        "qualifications": "MBBS",
        "council_name": "Demo",
        "council_reg_number": "DEMO-01",
    }
    response = await client.post("practitioners", headers=owner, json=doctor)
    assert response.status_code == 201, response.text
    doctor_path = "practitioners/" + response.json()["id"]
    assert (
        await client.patch(doctor_path, headers=owner, json={"display_order": 2})
    ).status_code == 200
    assert (await client.get(public, params=alias)).json()["practitioners"][0]["display_order"] == 2
    assert (await client.delete(doctor_path, headers=owner)).status_code == 204
    assert (await client.get(public, params=alias)).json()["practitioners"] == []
    assert (
        await client.patch(path, headers=owner, json={"custom_domain": None})
    ).status_code == 200
    assert (await client.get(public, params=alias)).status_code == 404


async def test_auth_boundaries(client):
    result = await client.get("auth/me", headers={"Authorization": "Bearer invalid"})
    assert result.status_code == 401
    assert result.json()["error"]["request_id"] == result.headers["x-request-id"]
    data = {"email": "unknown@example.test", "password": "Secret-not-logged"}
    result = await client.post("auth/login", json=data, headers={"Origin": "https://other.test"})
    assert result.status_code == 403
    result = await client.post("auth/login", json=data | {"role": "staff"})
    assert result.status_code == 422 and data["password"] not in result.text


async def test_error_contract(client):
    from app.main import app

    schema = app.openapi()
    responses = schema["paths"]["/api/v1/tariff-items"]["post"]["responses"]
    for status in ("401", "403", "409", "422", "503"):
        assert responses[status]["content"]["application/json"]["schema"] == {
            "$ref": "#/components/schemas/ErrorResponse"
        }
    result = await client.post("auth/login", json={})
    assert set(result.json()) == {"error"}
    assert set(result.json()["error"]) == {"code", "message", "request_id"}


async def test_login_budget_is_per_account_not_next_server(client, demo, database):
    import hashlib

    # Simulate a busy Next.js gateway without creating 120 accounts.
    conn = await asyncpg.connect(database[1].replace("postgresql+asyncpg:", "postgresql:"))
    try:
        key = hashlib.sha256(b"ip:127.0.0.1").hexdigest()
        await conn.execute(
            """INSERT INTO clinic.login_limits VALUES ($1,120,now()+interval '5 minutes')
                               ON CONFLICT (key) DO UPDATE SET hits=120""",
            key,
        )
        await login(client, "staff@deshmukh.test", demo)
        account = hashlib.sha256(b"email:staff@deshmukh.test").hexdigest()
        assert not await conn.fetchval("SELECT hits FROM clinic.login_limits WHERE key=$1", account)
        await conn.execute(
            """INSERT INTO clinic.login_limits VALUES ($1,10,now()+interval '5 minutes')
                               ON CONFLICT (key) DO UPDATE SET hits=10""",
            account,
        )
        result = await client.post(
            "auth/login", json={"email": "staff@deshmukh.test", "password": demo}
        )
        assert result.status_code == 429
        await login(client, "owner@deshmukh.test", demo)
    finally:
        await conn.execute("DELETE FROM clinic.login_limits")
        await conn.close()
