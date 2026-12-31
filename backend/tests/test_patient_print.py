import asyncio
from uuid import UUID

import asyncpg
import pytest
from sqlalchemy.ext.asyncio import create_async_engine
from test_billing import billing as billing
from test_billing import connect, scope
from test_billing_api import DECISION, EMERGENCY, auth, create, issue, key, post, user
from test_billing_api import db as db
from test_billing_api import staff as staff
from test_documents import bucket as bucket
from test_documents import clinic, pdf

from app import worker
from app.services import patient_pdf


def request(path, paper="thermal"):
    collection, record = path.split("/")
    return {"kind": collection[:-1], "record_id": record, "format": paper}


@pytest.fixture
async def process(print_database, monkeypatch, bucket):
    outputs = []

    def render(kind, paper, source):
        outputs.append((kind, paper, source))
        return pdf()

    monkeypatch.setattr(patient_pdf, "render_patient", render)
    engine = create_async_engine(print_database)

    async def run():
        assert await worker.run_once(engine, "patient")
        return outputs[-1]

    try:
        yield run
    finally:
        await engine.dispose()


async def test_bill_print_is_private_and_revoked_on_cancel(
    client, billing, db, staff, process, bucket, database
):
    tenant, owner, _, _ = billing
    path = await create(client)
    body = request(path)
    for extra in ({"format": "a3"}, {"source": {}}, {"patient_name": "Fake"}, {"total_paise": 1}):
        assert (await client.post("documents", json=body | extra)).status_code == 422
    assert (await client.post("documents", json=body)).status_code == 409
    await post(client, path + "/lines", EMERGENCY)
    bill = await post(client, path + "/finalize", headers=key())
    one, two = await asyncio.gather(*(post(client, "documents", body) for _ in range(2)))
    assert one == two == {"id": one["id"], "status": "queued"}
    status = "documents/" + one["id"]
    kind, paper, source = await process()
    assert (kind, paper, source["total_paise"]) == ("bill", "thermal", bill["total_paise"])
    assert source["lines"][0]["emergency_reason"] == EMERGENCY["emergency_reason"]
    assert all(k.startswith(f"patient-print/{tenant}/") for k in bucket)
    ready = (await client.get(status)).json()
    assert ready["status"] == "ready"
    url = "http://test" + ready["download_url"]
    response = await client.get(url)
    assert response.status_code == 200 and response.content in bucket.values()
    assert "no-store" in response.headers["cache-control"]
    assert "Patient" not in response.headers["content-disposition"]
    assert (await client.get(url, headers=auth(owner))).status_code == 403
    other = (await clinic(db))[0]
    await db.execute("UPDATE establishments SET subscription_tier='practice' WHERE id=$1", other)
    foreign = await user(db, other, "clinic_owner")
    assert (await client.get(url, headers=auth(foreign))).status_code == 404
    assert (await client.post("documents", json=body, headers=auth(foreign))).status_code == 404
    runtime = await connect(database[0])
    try:
        async with runtime.transaction():
            await scope(runtime, other, foreign)
            assert not await runtime.fetchval(
                "SELECT 1 FROM clinic.patient_jobs WHERE id=$1", UUID(one["id"])
            )
            with pytest.raises(asyncpg.InsufficientPrivilegeError):
                async with runtime.transaction():
                    await runtime.fetchval("SELECT clinic.claim_patient_print()")
    finally:
        await runtime.close()
    await db.execute("UPDATE establishments SET subscription_tier='starter' WHERE id=$1", tenant)
    assert (await client.post("documents", json=body)).status_code == 402
    assert (await client.get(url)).status_code in (402, 404)
    await db.execute("UPDATE establishments SET subscription_tier='practice' WHERE id=$1", tenant)
    await post(client, path + "/cancel", {"reason": "Correction"}, headers=auth(owner))
    assert (await client.get(url)).status_code == 409
    assert (await client.get(status)).json() == {"id": one["id"], "status": "failed"}
    assert (await client.post("documents", json=body)).status_code == 409


@pytest.mark.parametrize("decision", ["consented", "declined"])
async def test_printed_estimate_tracks_signed_decision(
    client, staff, process, print_database, decision
):
    path, _ = await issue(client)
    body = request(path, "a4")
    job = await post(client, "documents", body)
    assert (await process())[2]["decision"] is None
    ready = (await client.get("documents/" + job["id"])).json()
    unsigned = "http://test" + ready["download_url"]
    assert (await client.get(unsigned)).status_code == 200
    pending = await post(client, "documents", request(path))
    runtime = await connect(print_database)
    try:
        claim = await runtime.fetchrow(
            """SELECT j->>'id' AS id,j->>'lease' AS lease,j::text AS payload
               FROM clinic.claim_patient_print() AS x(j)"""
        )
        assert claim["id"] == pending["id"] and "patient_name" not in claim["payload"]
        await post(client, path + "/decision", DECISION | {"decision": decision})
        assert (await client.get(unsigned)).status_code == 409
        assert not await runtime.fetchval(
            "SELECT clinic.finish_patient_print($1,$2,true)", claim["id"], claim["lease"]
        )
    finally:
        await runtime.close()
    signed = await post(client, "documents", body)
    assert signed["id"] != job["id"]
    kind, paper, source = await process()
    assert (kind, paper, source["status"]) == ("estimate", "a4", decision)
    assert source["decision"]["method"] == "signed_paper"
    assert (await client.get("documents/" + signed["id"])).json()["status"] == "ready"


async def test_print_worker_and_api_have_disjoint_grants(database):
    runtime = await connect(database[0])
    try:
        for signature in (
            "claim_patient_print()",
            "load_patient_print(uuid,uuid)",
            "finish_patient_print(uuid,uuid,boolean)",
        ):
            assert not await runtime.fetchval(
                "SELECT has_function_privilege(current_user,$1::text,'EXECUTE')",
                "clinic." + signature,
            )
        with pytest.raises(asyncpg.InsufficientPrivilegeError):
            await runtime.execute("SELECT clinic.claim_patient_print()")
        assert not await runtime.fetchval(
            "SELECT has_table_privilege('clinic_print','public.bills','SELECT')"
        )
        assert not await runtime.fetchval("SELECT pg_has_role('clinic_print','MEMBER')")
    finally:
        await runtime.close()
