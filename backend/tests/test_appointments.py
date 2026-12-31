import asyncio
from datetime import datetime
from uuid import uuid4

import asyncpg
import pytest
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

PAYLOAD = {
    "name": "सई पाटील",
    "mobile": "+91 ९८७६५ ४३२१०",
    "request_type": "callback",
    "consent": True,
}


def test_multilingual_validation():
    from app.schemas.appointments import IST, AppointmentCreate

    assert AppointmentCreate(**PAYLOAD).mobile == "9876543210"
    assert AppointmentCreate(**(PAYLOAD | {"preferred_time": "09:30"})).preferred_time
    for name in ["A. D'Souza", "साक्षी", "श्री राम", "ज़ोया"]:
        assert AppointmentCreate(**(PAYLOAD | {"name": name})).name
    for change in (
        {"name": "   "},
        {"name": "..."},
        {"name": "A\nB"},
        {"name": "a" * 101},
        {"mobile": "1234567890"},
        {"mobile": "9876543210 ext 123"},
        {"request_type": "diagnosis"},
        {"preferred_date": "2000-01-01"},
        {"preferred_date": 2100000000},
        {"preferred_date": datetime.now(IST).date().isoformat(), "preferred_time": "00:00"},
        {"preferred_time": "25:30"},
        {"preferred_time": 120},
        {"consent": False},
        {"consent": 1},
        {"consent": "true"},
        {"establishment_id": str(uuid4())},
        {"symptoms": "not allowed"},
    ):
        with pytest.raises(ValueError):
            AppointmentCreate(**(PAYLOAD | change))


@pytest.fixture
async def db(database):
    conn = await asyncpg.connect(database[1].replace("postgresql+asyncpg:", "postgresql:"))
    try:
        yield conn
    finally:
        await conn.close()


async def clinic(db):
    slug = uuid4().hex
    tenant = await db.fetchval(
        """INSERT INTO establishments(slug,name_en,facility_type,medicine_system,is_published,
        custom_domain,domain_verified_at) VALUES($1,'Test','clinic','allopathy',true,$2,now())
        RETURNING id""",
        slug,
        slug + ".example.test",
    )
    return tenant, slug


async def login(db, tenant, role):
    from app.core.security import token_for

    uid = await db.fetchval(
        """INSERT INTO users(email,hashed_password,full_name,role,establishment_id)
        VALUES ($1,'unused','Test',$2,$3) RETURNING id""",
        f"{uuid4()}@example.test",
        role,
        tenant,
    )
    return {"Authorization": f"Bearer {token_for(uid).access_token}"}


async def submit(client, slug, data=PAYLOAD, *, key=None, host=None):
    return await client.post(
        "public/appointments",
        params={"host": host or slug + ".localhost", "slug": slug},
        headers={"Idempotency-Key": str(key or uuid4())},
        json=data,
    )


async def test_resolves_again_and_deduplicates_atomically(client, db):
    tenant, slug = await clinic(db)
    key = uuid4()
    data = PAYLOAD | {"preferred_date": "2099-01-01", "preferred_time": "09:30"}
    results = await asyncio.gather(*(submit(client, slug, data, key=key) for _ in range(5)))
    for result in results:
        assert result.status_code == 204 and not result.content
    assert (
        await db.fetchval("SELECT count(*) FROM appointments WHERE establishment_id=$1", tenant)
        == 1
    )
    assert (await submit(client, slug, key=key)).status_code == 409
    alias = slug + ".example.test"
    assert (await submit(client, slug, data, host=alias, key=key)).status_code == 204
    assert (await submit(client, "stale", host=alias)).status_code == 404
    for extra in ({"consent": False}, {"establishment_id": str(tenant)}, {"symptoms": "secret"}):
        result = await submit(client, slug, PAYLOAD | extra)
        assert result.status_code == 422 and "secret" not in result.text
        assert PAYLOAD["name"] not in result.text and "9876543210" not in result.text
    await db.execute("UPDATE establishments SET domain_verified_at=NULL WHERE id=$1", tenant)
    assert (await submit(client, slug, host=alias)).status_code == 404
    await db.execute("UPDATE establishments SET is_published=false WHERE id=$1", tenant)
    assert (await submit(client, slug, data, key=key)).status_code == 404
    await db.execute(
        "UPDATE establishments SET is_published=true,is_active=false WHERE id=$1", tenant
    )
    assert (await submit(client, slug)).status_code == 404


async def test_shared_limits_and_pagination(client, db):
    tenant, slug = await clinic(db)
    owner = await login(db, tenant, "clinic_owner")
    results = await asyncio.gather(
        *(
            submit(client, slug, PAYLOAD | {"mobile": mobile})
            for mobile in [PAYLOAD["mobile"], "9876543210"] * 3
        )
    )
    assert sorted(result.status_code for result in results) == [204] * 3 + [429] * 3
    first = (await client.get("appointments?limit=2", headers=owner)).json()
    last = (await client.get("appointments?limit=2&offset=2", headers=owner)).json()
    assert first["total"] == last["total"] == 3
    assert len(first["items"]) == 2 and len(last["items"]) == 1
    assert len({row["id"] for row in first["items"] + last["items"]}) == 3
    await db.execute(
        """INSERT INTO appointments(establishment_id,request_id,name,mobile,request_type,consented_at)
           SELECT $1,gen_random_uuid(),'Test', ('8000000000'::bigint + i)::text,'callback',now()
           FROM generate_series(1,57) AS i""",
        tenant,
    )
    assert (await submit(client, slug, PAYLOAD | {"mobile": "9000012345"})).status_code == 429


async def test_staff_scope_status_and_audit(client, db, database):
    tenant, slug = await clinic(db)
    owner = await login(db, tenant, "clinic_owner")
    staff = await login(db, tenant, "staff")
    second = await login(db, (await clinic(db))[0], "clinic_owner")
    platform = await login(db, None, "superadmin")
    assert (await submit(client, slug)).status_code == 204
    assert (await client.get("appointments")).status_code == 401
    assert (await client.get("appointments", headers=platform)).status_code == 403
    assert (await client.get("appointments", headers=second)).json()["total"] == 0
    item = (await client.get("appointments", headers=staff)).json()["items"][0]
    assert item["name"] == PAYLOAD["name"] and item["mobile"] == "9876543210"
    assert item["status"] == "new" and "request_id" not in item
    path = "appointments/" + item["id"]
    change = {"status": "contacted", "expected_status": "new"}
    assert (await client.patch(path, headers=second, json=change)).status_code == 404
    assert (await client.patch(path, headers=staff, json=change | {"name": "X"})).status_code == 422
    assert (await client.patch(path, headers=staff, json=change)).status_code == 204
    assert (await client.patch(path, headers=owner, json=change)).status_code == 409
    closing = {"status": "closed", "expected_status": "contacted"}
    assert (await client.patch(path, headers=owner, json=closing)).status_code == 204
    logs = await db.fetch("SELECT * FROM audit_log WHERE entity_id=$1", item["id"])
    assert {row["action"] for row in logs} == {"new -> contacted", "contacted -> closed"}
    assert all(row["actor_id"] and row["establishment_id"] == tenant for row in logs)
    assert PAYLOAD["name"] not in str(logs) and "9876543210" not in str(logs)

    runtime = await asyncpg.connect(database[0].replace("postgresql+asyncpg:", "postgresql:"))
    try:
        assert not await runtime.fetchval("SELECT EXISTS(SELECT FROM appointments)")
        assert await runtime.fetchval(
            "SELECT relforcerowsecurity FROM pg_class WHERE oid='appointments'::regclass"
        )
        for statement in [
            "INSERT INTO appointments DEFAULT VALUES",
            "DELETE FROM appointments",
            "UPDATE appointments SET name='Changed'",
        ]:
            with pytest.raises(asyncpg.InsufficientPrivilegeError):
                await runtime.execute(statement)
    finally:
        await runtime.close()


async def test_purge_only_after_180_days(client, db, database):
    from app.appointment_retention import purge

    tenant, slug = await clinic(db)
    for days in (179, 180, 181):
        key = uuid4()
        assert (await submit(client, slug, key=key)).status_code == 204
        await db.execute(
            """UPDATE appointments SET created_at=now()-interval '1 day' * $1
               WHERE establishment_id=$2 AND request_id=$3""",
            days,
            tenant,
            key,
        )
    await db.execute("UPDATE establishments SET is_active=false WHERE id=$1", tenant)
    engine = create_async_engine(database[0])
    try:
        sessions = async_sessionmaker(engine)
        await purge(sessions)
        await purge(sessions)
    finally:
        await engine.dispose()
    assert (
        await db.fetchval("SELECT count(*) FROM appointments WHERE establishment_id=$1", tenant)
        == 1
    )
