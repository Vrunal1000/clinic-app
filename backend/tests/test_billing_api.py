import asyncio
import json
from uuid import UUID, uuid4

import asyncpg
import pytest
from test_billing import billing as billing
from test_billing import connect, scope

from app.core.config import settings
from app.core.security import token_for

PATIENT = {"patient_name": "Patient", "patient_phone": "1234567890"}
ESTIMATE = PATIENT | {"reason": "Additional procedure"}
LINE = {"description": "Extra dressing", "quantity": 2, "unit_price_paise": 10001}
DECISION = {
    "decision": "consented",
    "name": "Patient",
    "relation": "Self",
    "method": "signed_paper",
}
EMERGENCY = LINE | {"kind": "emergency", "emergency_reason": "Immediate care"}


def auth(user):
    return {"Authorization": f"Bearer {token_for(user).access_token}"}


async def user(db, tenant, role):
    return await db.fetchval(
        """INSERT INTO users(email,hashed_password,full_name,role,establishment_id)
           VALUES ($1,'unused','Test',$2,$3) RETURNING id""",
        f"{uuid4()}@example.test",
        role,
        tenant,
    )


@pytest.fixture
async def db(database, billing):
    conn = await connect(database[1])
    try:
        await conn.execute(
            "SELECT set_config('app.user_id',$1,false), set_config('app.tenant_id',$2,false)",
            str(billing[1]),
            str(billing[0]),
        )
        yield conn
    finally:
        await conn.close()


@pytest.fixture
async def staff(client, billing, db):
    actor = await user(db, billing[0], "staff")
    client.headers.update(auth(actor))
    return actor


async def reviewed(client, path, headers=None):
    draft = (await client.get(path, headers=headers)).json()
    return {"X-Draft-Revision": draft["revision"], **(headers or {})}


async def post(client, path, data=None, **kwargs):
    if path.endswith(("/issue", "/finalize")):
        kwargs["headers"] = await reviewed(client, path.rsplit("/", 1)[0], kwargs.get("headers"))
    response = await client.post(path, json=data, **kwargs)
    assert response.is_success, response.text
    return response.json()


def fail(response, status, code):
    assert response.status_code == status, response.text
    assert response.json()["error"]["code"] == code
    assert response.json()["error"]["request_id"] == response.headers["x-request-id"]
    assert PATIENT["patient_phone"] not in response.text


async def source(db, tenant, path):
    collection, record = path.split("/")
    data = await db.fetchval(
        "SELECT clinic.patient_source($1,$2,$3)", tenant, collection[:-1], UUID(record)
    )
    return json.loads(data) if data else None


async def create(client, collection="bills", data=PATIENT):
    record = await post(client, collection, data)
    assert record["status"] == "draft" and record["lines"] == []
    assert record["number"] is None and record["total_paise"] == 0
    return f"{collection}/{record['id']}"


async def issue(client):
    path = await create(client, "estimates", ESTIMATE)
    await post(client, path + "/lines", LINE)
    estimate = await post(client, path + "/issue")
    assert estimate["number"] and estimate["total_paise"] == 20002
    return path, {
        "kind": "additional",
        "estimate_line_id": estimate["lines"][0]["id"],
        "quantity": 2,
        "unit_price_paise": 9999,
    }


def key():
    return {"Idempotency-Key": str(uuid4())}


@pytest.mark.parametrize(
    "collection,patient,line,action",
    (("bills", PATIENT, EMERGENCY, "finalize"), ("estimates", ESTIMATE, LINE, "issue")),
)
async def test_reviewed_revision_required(client, staff, collection, patient, line, action):
    path = await create(client, collection, patient)
    endpoint = f"{path}/{action}"
    headers = key() if collection == "bills" else {}
    first = await post(client, path + "/lines", line)
    fail(await client.post(endpoint, headers=headers), 422, "VALIDATION_FAILED")
    initial = (await client.get(collection)).json()["items"][0]
    assert UUID(initial["revision"]) == UUID(first["revision"])
    fail(
        await client.post(
            endpoint, headers=headers | {"X-Draft-Revision": f'"{first["revision"]}"'}
        ),
        422,
        "VALIDATION_FAILED",
    )
    previous = await reviewed(client, path, headers)
    second = await post(client, path + "/lines", line)
    fail(await client.post(endpoint, headers=previous), 409, "DOCUMENT_LOCKED")
    unchanged = (await client.get(path)).json()
    assert unchanged == second and unchanged["status"] == "draft"
    removed = (await client.delete(path + "/lines/" + second["lines"][1]["id"])).json()
    assert removed["lines"] == first["lines"]
    assert removed["revision"] not in (first["revision"], second["revision"])
    fail(await client.post(endpoint, headers=previous), 409, "DOCUMENT_LOCKED")
    final = await post(client, endpoint, headers=headers)
    if collection == "bills":
        # A successful replay identifies the invoice, not a new draft to review.
        assert (await client.post(endpoint, headers=previous)).json() == final
    else:
        assert final["status"] == "issued"


async def test_owner_edits_invalidate_review_under_lock(client, staff, billing, database):
    path = await create(client)
    first = await post(client, path + "/lines", EMERGENCY)
    headers = await reviewed(client, path, key())
    patched = (await client.patch(path, json={"patient_name": "Corrected"})).json()
    assert patched["revision"] != first["revision"]
    fail(await client.post(path + "/finalize", headers=headers), 409, "DOCUMENT_LOCKED")
    writer, reviewer = await connect(database[0]), await connect(database[0])
    try:
        tenant, owner, _, _ = billing
        bill_id = UUID(first["id"])

        async def finalize():
            async with reviewer.transaction():
                await scope(reviewer, tenant, staff)
                return await reviewer.fetchval(
                    "SELECT clinic.billing_command($1,'finalize',$2,$3)",
                    tenant,
                    bill_id,
                    json.dumps({"revision": patched["revision"], "key": str(uuid4())}),
                )

        async with writer.transaction():
            await scope(writer, tenant, owner)
            await writer.execute("UPDATE bill_items SET quantity=3 WHERE bill_id=$1", bill_id)
            edited = await writer.fetchval("SELECT revision FROM bills WHERE id=$1", bill_id)
            assert edited != UUID(patched["revision"])
            revision = await writer.fetchval(
                "UPDATE bills SET patient_phone='', revision=$1 WHERE id=$2 RETURNING revision",
                UUID(patched["revision"]),
                bill_id,
            )
            assert revision not in (edited, UUID(patched["revision"]))
            pending = asyncio.create_task(finalize())
            async with asyncio.timeout(10):
                while not await writer.fetchval(
                    "SELECT pg_backend_pid()=ANY(pg_blocking_pids($1))", reviewer.get_server_pid()
                ):
                    if pending.done():
                        await pending
                        pytest.fail("Finalization did not wait for the editor")
        with pytest.raises(asyncpg.CheckViolationError) as exc:
            await pending
        assert exc.value.constraint_name == "DOCUMENT_LOCKED"
    finally:
        await writer.close()
        await reviewer.close()


async def test_restart_stale_replacement_in_place(client, staff, db, billing):
    tenant = billing[0]
    admin = auth(await user(db, tenant, "clinic_admin"))
    original = await create(client)
    await post(client, original + "/lines", EMERGENCY)
    bill = await post(client, original + "/finalize", headers=key())
    await post(client, original + "/cancel", {"reason": "Correction"}, headers=admin)
    reissue = original + "/reissue"
    replacement = await post(client, reissue, headers=admin)
    path = "bills/" + replacement["id"]
    previous = await post(client, path + "/lines", EMERGENCY)
    fail(await client.post(reissue, headers=admin), 409, "CONFLICT")
    assert (await client.get(path)).json() == previous
    await db.execute("SELECT clinic.publish($1)", tenant)
    fail(await client.post(reissue), 403, "FORBIDDEN")
    fail(
        await client.post(path + "/finalize", headers=await reviewed(client, path, key())),
        409,
        "TARIFF_SUPERSEDED",
    )
    restarted = await post(client, reissue, headers=admin)
    assert restarted["id"] == previous["id"] and restarted["replaces_bill_id"] == bill["id"]
    assert restarted["revision"] != previous["revision"]
    assert restarted["lines"] == [] and restarted["total_paise"] == 0
    assert (
        await db.fetchval(
            """SELECT count(*) FROM audit_log WHERE establishment_id=$1 AND entity='bills'
           AND entity_id=$2 AND action='RESTART_REPLACEMENT'""",
            tenant,
            UUID(previous["id"]),
        )
        == 1
    )
    assert (
        await db.fetchval(
            """SELECT count(*) FROM audit_log WHERE establishment_id=$1 AND entity='bill_items'
           AND entity_id=$2 AND action IN ('INSERT','DELETE')""",
            tenant,
            UUID(previous["lines"][0]["id"]),
        )
        == 2
    )
    fail(await client.post(reissue, headers=admin), 409, "CONFLICT")
    rate = (await client.get("billing/rates")).json()["items"][0]
    await post(
        client,
        path + "/lines",
        {"kind": "tariff", "tariff_item_id": rate["id"], "quantity": 1, "unit_price_paise": 49999},
    )
    assert (await post(client, path + "/finalize", headers=key()))["number"] == 2
    await db.execute("SELECT clinic.publish($1)", tenant)
    fail(await client.post(reissue, headers=admin), 409, "CONFLICT")


async def test_staff_lifecycle_snapshot_and_replay(client, db, billing, staff):
    tenant, owner, _, item = billing
    rates = (await client.get("billing/rates")).json()
    assert rates == {
        "items": [{"id": str(item), "code": "A", "name_en": "Visit", "standard_rate_paise": 50000}],
        "next_cursor": None,
    }
    path = await create(client)
    assert await source(db, tenant, path) is None
    fail(
        await client.post(path + "/finalize", headers=await reviewed(client, path, key())),
        422,
        "VALIDATION_FAILED",
    )
    draft = await post(client, path + "/lines", EMERGENCY)
    assert draft["total_paise"] == 20002
    assert (await client.delete(path + "/lines/" + draft["lines"][0]["id"])).json()["lines"] == []
    patient = (await client.patch(path, json={"patient_name": "Corrected"})).json()
    assert patient["patient_phone"] == PATIENT["patient_phone"]
    await post(client, path + "/lines", EMERGENCY)
    tariff = {
        "kind": "tariff",
        "tariff_item_id": str(item),
        "quantity": 3,
        "unit_price_paise": 49999,
    }
    await post(client, path + "/lines", tariff)
    fail(
        await client.post(path + "/finalize", headers=await reviewed(client, path)),
        422,
        "VALIDATION_FAILED",
    )
    headers = key()
    final, retry = await asyncio.gather(
        *(post(client, path + "/finalize", headers=headers) for _ in range(2))
    )
    assert final == retry == (await client.get(path)).json()
    assert final["number"] == 1 and final["total_paise"] == 169999
    assert final["patient_name"] == "Corrected"
    fail(
        await client.post(path + "/finalize", headers=await reviewed(client, path, key())),
        409,
        "DOCUMENT_LOCKED",
    )
    fail(await client.patch(path, json=PATIENT), 409, "DOCUMENT_LOCKED")
    fail(await client.post(path + "/lines", json=EMERGENCY), 409, "DOCUMENT_LOCKED")
    other = await create(client)
    await post(client, other + "/lines", EMERGENCY)
    fail(
        await client.post(other + "/finalize", headers=await reviewed(client, other, headers)),
        409,
        "CONFLICT",
    )
    frozen = await source(db, tenant, path)
    assert frozen["clinic"] == {
        "name_en": "Test",
        "phone": "",
        "address": "",
        "registration_number": None,
    }
    assert frozen["lines"] == final["lines"]
    assert frozen["version"] == 1 and frozen["issued_at"] and frozen["total_paise"] == 169999
    assert frozen["lines"][0]["emergency_reason"] == EMERGENCY["emergency_reason"]
    await db.execute("UPDATE establishments SET name_en='New clinic' WHERE id=$1", tenant)
    await db.execute("SELECT clinic.publish($1)", tenant)
    assert frozen == await source(db, tenant, path)
    fail(
        await client.post(other + "/finalize", headers=await reviewed(client, other, key())),
        409,
        "TARIFF_SUPERSEDED",
    )
    cancel = {"reason": "Correction"}
    fail(await client.post(path + "/cancel", json=cancel), 403, "FORBIDDEN")
    admin = auth(await user(db, tenant, "clinic_admin"))
    cancelled = await post(client, path + "/cancel", cancel, headers=admin)
    assert cancelled["status"] == "cancelled" and cancelled["cancel_reason"] == "Correction"
    assert await source(db, tenant, path) is None
    fail(await client.post(path + "/reissue"), 403, "FORBIDDEN")
    replacement = await post(client, path + "/reissue", headers=admin)
    assert replacement["status"] == "draft" and replacement["replaces_bill_id"] == final["id"]
    fail(await client.post(path + "/reissue", headers=auth(owner)), 409, "CONFLICT")
    await post(client, f"bills/{replacement['id']}/lines", EMERGENCY)
    page = (await client.get("bills?limit=1")).json()
    assert len(page["items"]) == 1 and page["next_cursor"]
    second = (await client.get("bills", params={"cursor": page["next_cursor"]})).json()
    assert len(second["items"]) == 2 and second["next_cursor"] is None
    assert page["items"][0] not in second["items"]
    assert (
        await db.fetchval(
            """SELECT count(*) FROM audit_log WHERE establishment_id=$1 AND actor_id=$2
           AND entity='bills' AND entity_id=$3 AND action='UPDATE'""",
            tenant,
            staff,
            UUID(final["id"]),
        )
        == 6  # Four line revisions, patient correction and one finalization.
    )


async def test_decisions_and_patient_binding(client, staff, db, billing):
    tenant = billing[0]
    estimate, line = await issue(client)
    bill = await create(client)
    assert (await source(db, tenant, estimate))["decision"] is None
    fail(await client.post(bill + "/lines", json=line), 422, "CONSENT_REQUIRED")
    fail(await client.post(estimate + "/lines", json=LINE), 409, "DOCUMENT_LOCKED")
    fail(
        await client.delete(estimate + "/lines/" + line["estimate_line_id"]), 409, "DOCUMENT_LOCKED"
    )
    declined = await post(client, estimate + "/decision", DECISION | {"decision": "declined"})
    assert declined["status"] == "declined"
    fail(await client.post(estimate + "/decision", json=DECISION), 409, "DOCUMENT_LOCKED")
    fail(await client.post(bill + "/lines", json=line), 422, "CONSENT_REQUIRED")
    assert (await source(db, tenant, estimate))["status"] == "declined"
    estimate, line = await issue(client)
    await post(client, estimate + "/decision", DECISION)
    snapshot = await source(db, tenant, estimate)
    assert snapshot["decision"]["method"] == "signed_paper" and snapshot["decision"]["decided_at"]
    assert snapshot["reason"] == ESTIMATE["reason"] and snapshot["lines"][0]["kind"] is None
    assert len((await client.get("estimates")).json()["items"]) == 2
    for update in ({"patient_name": "Someone else"}, {"patient_phone": ""}):
        different = await create(client, data=PATIENT | update)
        fail(await client.post(different + "/lines", json=line), 422, "CONSENT_REQUIRED")
    for update in ({"quantity": 3}, {"unit_price_paise": 10002}):
        fail(await client.post(bill + "/lines", json=line | update), 422, "ESTIMATE_EXCEEDED")
    draft = await post(client, bill + "/lines", line)
    assert draft["lines"][0]["description"] == LINE["description"]
    fail(await client.patch(bill, json={"patient_name": "Changed"}), 422, "CONSENT_REQUIRED")
    fail(await client.post(bill + "/lines", json=line), 422, "ESTIMATE_EXCEEDED")
    await db.execute("SELECT clinic.publish($1)", tenant)
    fresh = await create(client)
    fail(await client.post(fresh + "/lines", json=line), 409, "TARIFF_SUPERSEDED")
    assert snapshot == await source(db, tenant, estimate)


async def test_concurrent_invoices_consume_only_finalized_quantity(client, staff, billing):
    estimate, line = await issue(client)
    await post(client, estimate + "/decision", DECISION)
    bills = [await create(client), await create(client)]
    for path in bills:
        await post(client, path + "/lines", line | {"quantity": 1})
        await post(client, path + "/lines", line | {"quantity": 1})
    reviewed_bills = [(b, await reviewed(client, b, key())) for b in bills]
    results = await asyncio.gather(
        *(client.post(b + "/finalize", headers=h) for b, h in reviewed_bills)
    )
    assert sorted(r.status_code for r in results) == [200, 422]
    loser = next(i for i, r in enumerate(results) if r.status_code == 422)
    fail(results[loser], 422, "ESTIMATE_EXCEEDED")
    await post(
        client, bills[1 - loser] + "/cancel", {"reason": "Mistake"}, headers=auth(billing[1])
    )
    final = await post(client, bills[loser] + "/finalize", headers=key())
    assert final["status"] == "finalized" and final["number"] == 2


async def test_normalized_caps_and_strict_input(client, staff, billing):
    path = await create(client)
    estimate = await create(client, "estimates", ESTIMATE)
    for name in (" viSiT ", "Ｖｉｓｉｔ", "भे\u200dट", "\tपरामर्श ", "Vi-sit."):
        line = LINE | {"description": name, "unit_price_paise": 50001}
        fail(await client.post(estimate + "/lines", json=line), 422, "RATE_EXCEEDS_TARIFF")
        fail(await client.post(path + "/lines", json=EMERGENCY | line), 422, "RATE_EXCEEDS_TARIFF")
    linked = LINE | {"tariff_item_id": str(billing[3]), "unit_price_paise": 50001}
    fail(await client.post(estimate + "/lines", json=linked), 422, "RATE_EXCEEDS_TARIFF")
    listed = {k: v for k, v in linked.items() if k != "description"} | {"kind": "tariff"}
    fail(await client.post(path + "/lines", json=listed), 422, "RATE_EXCEEDS_TARIFF")
    draft = await post(client, estimate + "/lines", linked | {"unit_price_paise": 50000})
    removed = await client.delete(estimate + "/lines/" + draft["lines"][0]["id"])
    assert removed.json()["lines"] == []
    fail(
        await client.post(estimate + "/issue", headers=await reviewed(client, estimate)),
        422,
        "VALIDATION_FAILED",
    )
    for invalid in (
        {"quantity": True},
        {"quantity": "2"},
        {"unit_price_paise": 1.0},
        {"emergency_reason": " "},
        {"description": "\x00"},
        {"extra_consent_obtained": True},
    ):
        fail(await client.post(path + "/lines", json=EMERGENCY | invalid), 422, "VALIDATION_FAILED")
    fail(await client.get("billing/rates?limit=101"), 422, "VALIDATION_FAILED")


async def test_blank_decisions_and_direct_commands(client, database, staff, db, billing):
    tenant = billing[0]
    estimate, _ = await issue(client)
    for field in ("name", "relation"):
        fail(
            await client.post(estimate + "/decision", json=DECISION | {field: "\u200b\t"}),
            422,
            "VALIDATION_FAILED",
        )
    fail(await client.post("bills", json={"patient_name": "\u200b"}), 422, "VALIDATION_FAILED")
    fail(
        await client.post("estimates", json=ESTIMATE | {"reason": "\u200b"}),
        422,
        "VALIDATION_FAILED",
    )
    runtime = await connect(database[0])
    try:
        async with runtime.transaction():
            await scope(runtime, tenant, staff)
            for target, op in ((tenant, "cancel"), (tenant, "reissue"), (uuid4(), "create_bill")):
                with pytest.raises(asyncpg.InsufficientPrivilegeError):
                    async with runtime.transaction():
                        await runtime.execute(
                            "SELECT clinic.billing_command($1,$2,NULL,'{}')", target, op
                        )
        await db.execute("UPDATE users SET is_active=false WHERE id=$1", staff)
        fail(await client.get(estimate), 401, "UNAUTHENTICATED")
    finally:
        await runtime.close()


async def test_current_rate_pagination_and_stale_links(client, staff, db, billing):
    tenant, _, _, old_item = billing
    await db.execute("UPDATE establishments SET subscription_tier='hospital' WHERE id=$1", tenant)
    await db.execute(
        """INSERT INTO tariff_items(establishment_id,version_id,code,category,name_en,name_mr,
                                    name_hi,standard_rate_paise,is_active)
           SELECT $1,v.id,i.code,'procedure','Follow Up','पुन्हा भेट','परामर्श',1234,i.active
           FROM tariff_versions v CROSS JOIN (VALUES ('B',true), ('C',false)) i(code,active)
           WHERE v.establishment_id=$1 AND v.status='draft'""",
        tenant,
    )
    stale = await create(client, "estimates", ESTIMATE)
    await post(client, stale + "/lines", LINE)
    await db.execute("SELECT clinic.publish($1)", tenant)
    fail(
        await client.post(stale + "/issue", headers=await reviewed(client, stale)),
        409,
        "TARIFF_SUPERSEDED",
    )
    first = (await client.get("billing/rates?limit=1")).json()
    second = (await client.get("billing/rates", params={"cursor": first["next_cursor"]})).json()
    rates = first["items"] + second["items"]
    assert len(rates) == 2 and {rate["code"] for rate in rates} == {"A", "B"}
    draft = await create(client)
    tariff = {
        "kind": "tariff",
        "quantity": 1,
        "unit_price_paise": 1,
        "tariff_item_id": str(old_item),
    }
    fail(await client.post(draft + "/lines", json=tariff), 409, "TARIFF_SUPERSEDED")
    for label in ("परामर्श", "Follow\t  up"):
        fail(
            await client.post(draft + "/lines", json=EMERGENCY | {"description": label}),
            422,
            "RATE_EXCEEDS_TARIFF",
        )


async def test_role_plan_rls_and_private_projection(client, database, db, billing, staff):
    tenant = billing[0]
    path = await create(client)
    estimate, line = await issue(client)
    other = await db.fetchval(
        """INSERT INTO establishments(slug,name_en,facility_type,medicine_system,subscription_tier)
           VALUES ($1,'Second','clinic','allopathy','hospital') RETURNING id""",
        uuid4().hex,
    )
    second = auth(await user(db, other, "staff"))
    root = auth(await user(db, None, "superadmin"))
    for url in (path, estimate):
        fail(await client.get(url, headers=second), 404, "NOT_FOUND")
    fail(await client.post(estimate + "/decision", json=DECISION, headers=second), 404, "NOT_FOUND")
    assert await source(db, other, estimate) is None
    assert (await client.get("estimates", headers=second)).json()["items"] == []
    fail(await client.get("bills", headers=root), 403, "FORBIDDEN")
    runtime = await connect(database[0])
    try:
        assert (
            await runtime.fetchval(
                """SELECT count(*) FROM pg_class WHERE relnamespace='public'::regnamespace
               AND relforcerowsecurity AND relrowsecurity AND relname IN ('estimates','estimate_lines')"""
            )
            == 2
        )
        assert not await runtime.fetchval("SELECT count(*) FROM estimate_lines")
        async with runtime.transaction():
            await scope(runtime, tenant, staff)
            assert await runtime.fetchval("SELECT count(*) FROM estimate_lines") == 1
            assert await runtime.execute("UPDATE bills SET status='finalized'") == "UPDATE 0"
            for sql in (
                "UPDATE estimates SET status='consented'",
                "SELECT clinic.patient_source(NULL,'bill',NULL)",
            ):
                with pytest.raises(asyncpg.InsufficientPrivilegeError):
                    async with runtime.transaction():
                        await runtime.execute(sql)
            await scope(runtime, tenant, billing[1])
            with pytest.raises(asyncpg.CheckViolationError):
                async with runtime.transaction():
                    await runtime.execute(
                        """INSERT INTO bill_items(establishment_id,version_id,bill_id,kind,
                           estimate_line_id,billed_rate_paise) VALUES($1,$2,$3,'additional',$4,1)""",
                        tenant,
                        billing[2],
                        UUID(path.split("/")[1]),
                        UUID(line["estimate_line_id"]),
                    )
            assert (
                await runtime.fetchval(
                    """SELECT count(*) FROM audit_log WHERE actor_id=$1 AND entity IN
                   ('estimates','estimate_lines')""",
                    staff,
                )
                == 4  # Draft, line, parent revision and issue.
            )
        await db.execute(
            "UPDATE establishments SET subscription_tier='starter' WHERE id=$1", tenant
        )
        for url in ("billing/rates", path, "estimates"):
            fail(await client.get(url), 402, "PLAN_REQUIRED")
        fail(await client.post("bills", json=PATIENT), 402, "PLAN_REQUIRED")
        async with runtime.transaction():
            await scope(runtime, tenant, billing[1])
            assert not await runtime.fetchval("SELECT count(*) FROM bills")
    finally:
        await runtime.close()


async def test_auth_and_cors(client):
    fail(await client.get("bills"), 401, "UNAUTHENTICATED")
    response = await client.options(
        "bills",
        headers={
            "Origin": settings.staff_origin,
            "Access-Control-Request-Method": "POST",
            "Access-Control-Request-Headers": "Idempotency-Key, X-Draft-Revision",
        },
    )
    assert response.status_code == 200
