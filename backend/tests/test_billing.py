import asyncio
from uuid import uuid4

import asyncpg
import pytest


async def connect(url):
    return await asyncpg.connect(url.replace("postgresql+asyncpg:", "postgresql:"))


@pytest.fixture
async def billing(database):
    db = await connect(database[1])
    try:
        tenant = await db.fetchval(
            """INSERT INTO establishments
          (slug,name_en,facility_type,medicine_system,subscription_tier)
          VALUES ($1,'Test','clinic','allopathy','practice') RETURNING id""",
            uuid4().hex,
        )
        actor = await db.fetchval(
            """INSERT INTO users(email,hashed_password,full_name,role,establishment_id)
          VALUES ($1,'unused','Test','clinic_owner',$2) RETURNING id""",
            f"{tenant}@example.test",
            tenant,
        )
        await db.execute(
            "SELECT set_config('app.user_id',$1,false),set_config('app.tenant_id',$2,false)",
            str(actor),
            str(tenant),
        )
        version = await db.fetchval(
            "SELECT id FROM tariff_versions WHERE establishment_id=$1", tenant
        )
        item = await db.fetchval(
            """INSERT INTO tariff_items(establishment_id,version_id,
           category,code,name_en,name_mr,name_hi,standard_rate_paise,max_rate_paise)
           VALUES ($1,$2,'consultation','A','Visit','भेट','परामर्श',50000,70000) RETURNING id""",
            tenant,
            version,
        )
        await db.execute("SELECT clinic.publish($1)", tenant)
        yield tenant, actor, version, item
    finally:
        await db.close()


async def scope(db, tenant, actor):
    await db.execute(
        "SELECT set_config('app.user_id',$1,true),set_config('app.tenant_id',$2,true)",
        str(actor),
        str(tenant),
    )


async def draft(db, tenant, version):
    return await db.fetchval(
        """INSERT INTO bills(establishment_id,version_id,patient_name)
                               VALUES ($1,$2,'Fixture') RETURNING id""",
        tenant,
        version,
    )


LINE = """INSERT INTO bill_items(establishment_id,version_id,bill_id,tariff_item_id,quantity,
          billed_rate_paise,published_rate_paise,extra_consent_obtained)
          VALUES ($1,$2,$3,$4,2,$5,70000,$6) RETURNING published_rate_paise"""


async def test_database_enforces_boundaries(database, billing):
    tenant, actor, version, item = billing
    db = await connect(database[0])
    try:
        assert not await db.fetchval(
            "SELECT rolbypassrls OR rolsuper FROM pg_roles WHERE rolname=current_user"
        )
        assert (
            await db.fetchval(
                """SELECT count(*) FROM pg_class WHERE relnamespace='public'::regnamespace
                   AND relforcerowsecurity AND relrowsecurity AND relname IN (
                   'users','establishments','practitioners','tariff_versions','tariff_items',
                   'bills','bill_items','audit_log')"""
            )
            == 8
        )
        assert await db.fetchval("SELECT count(*) FROM establishments") == 0
        async with db.transaction():
            await scope(db, tenant, actor)
            assert await db.fetchval("SELECT count(*) FROM establishments") == 1
            bill = await draft(db, tenant, version)
            for price, flag in ((50001, False), (50001, True), (50000, True)):
                with pytest.raises(asyncpg.CheckViolationError):
                    async with db.transaction():
                        await db.fetchval(LINE, tenant, version, bill, item, price, flag)
            assert await db.fetchval(LINE, tenant, version, bill, item, 50000, False) == 50000
            for query in (
                "UPDATE bill_items SET billed_rate_paise=50001",
                "UPDATE tariff_items SET standard_rate_paise=51000 WHERE id=$1",
            ):
                with pytest.raises(asyncpg.CheckViolationError):
                    async with db.transaction():
                        await db.execute(query, *([item] if "$1" in query else []))
            await db.execute("UPDATE bill_items SET billed_rate_paise=49000")
            total = await db.fetchval(
                "UPDATE bills SET status='finalized' WHERE id=$1 RETURNING total_paise", bill
            )
            assert total == 98000
            for query in ("UPDATE bills SET total_paise=0", "UPDATE bill_items SET quantity=1"):
                with pytest.raises(asyncpg.CheckViolationError):
                    async with db.transaction():
                        await db.execute(query)
            stale = await draft(db, tenant, version)
            await db.fetchval(LINE, tenant, version, stale, item, 50000, False)
            await db.execute("SELECT clinic.publish($1)", tenant)
            with pytest.raises(asyncpg.CheckViolationError):
                async with db.transaction():
                    await db.execute("UPDATE bills SET status='finalized' WHERE id=$1", stale)
        assert await db.fetchval("SELECT count(*) FROM bills") == 0
        async with db.transaction():
            await scope(db, uuid4(), actor)
            assert await db.fetchval("SELECT count(*) FROM tariff_items") == 0
    finally:
        await db.close()


async def test_concurrent_invoice_numbers(database, billing):
    tenant, actor, version, item = billing

    async def issue():
        db = await connect(database[0])
        try:
            async with db.transaction():
                await scope(db, tenant, actor)
                bill = await draft(db, tenant, version)
                await db.fetchval(LINE, tenant, version, bill, item, 50000, False)
                return await db.fetchval(
                    "UPDATE bills SET status='finalized' WHERE id=$1 RETURNING invoice_number", bill
                )
        finally:
            await db.close()

    assert sorted(await asyncio.gather(issue(), issue())) == [1, 2]


async def test_tariff_manager_does_not_inherit_owner_rights(database, billing):
    tenant, owner, version, _ = billing
    setup = await connect(database[1])
    email = f"{uuid4()}@example.test"
    try:
        actor = await setup.fetchval(
            """INSERT INTO users(email,hashed_password,full_name,role,establishment_id)
               VALUES ($1,'unused','Admin','staff',$2) RETURNING id""",
            email,
            tenant,
        )
    finally:
        await setup.close()
    db = await connect(database[0])
    try:
        async with db.transaction():
            await scope(db, tenant, owner)
            assert await db.fetchval("SELECT clinic.set_tariff_admin($1,$2,true)", tenant, email)
            await scope(db, tenant, actor)
            assert not await db.fetchval("SELECT clinic.member($1,true)", tenant)
            assert await db.fetchval("SELECT clinic.tariff_manager($1)", tenant)
            assert not await db.fetchval("SELECT clinic.tariff_manager($1)", uuid4())
            assert await db.execute("UPDATE establishments SET name_en='Denied'") == "UPDATE 0"
            for query, args in (
                ("SELECT clinic.set_tariff_admin($1,$2,false)", (tenant, email)),
                ("SELECT clinic.lock_draft($1)", (uuid4(),)),
                ("UPDATE tariff_versions SET revision=1", ()),
                ("UPDATE users SET role='clinic_owner'", ()),
                (
                    "INSERT INTO bills(establishment_id,version_id,patient_name) VALUES($1,$2,'X')",
                    (tenant, version),
                ),
            ):
                with pytest.raises(asyncpg.InsufficientPrivilegeError):
                    async with db.transaction():
                        await db.execute(query, *args)
            locked = await db.fetchval("SELECT clinic.lock_draft($1)", tenant)
            revision = await db.fetchval("SELECT revision FROM tariff_versions WHERE id=$1", locked)
            assert (
                await db.fetchval("SELECT clinic.publish($1,$2,$3)", tenant, locked, revision) == 2
            )
            await scope(db, tenant, owner)
            assert await db.fetchval("SELECT clinic.set_tariff_admin($1,$2,false)", tenant, email)
            await scope(db, tenant, actor)
            assert not await db.fetchval("SELECT clinic.tariff_manager($1)", tenant)
            with pytest.raises(asyncpg.InsufficientPrivilegeError):
                async with db.transaction():
                    await db.execute("SELECT clinic.publish($1,$2,$3)", tenant, locked, revision)
    finally:
        await db.close()


async def test_edit_invalidates_waiting_publication(database, billing):
    tenant, actor, _, _ = billing
    editor = await connect(database[0])
    publisher = await connect(database[0])
    try:
        async with editor.transaction():
            await scope(editor, tenant, actor)
            locked = await editor.fetchval("SELECT clinic.lock_draft($1)", tenant)
            revision = await editor.fetchval(
                "SELECT revision FROM tariff_versions WHERE id=$1", locked
            )
            await editor.execute(
                "UPDATE tariff_items SET standard_rate_paise=51000 WHERE version_id=$1", locked
            )

            async def publish():
                async with publisher.transaction():
                    await scope(publisher, tenant, actor)
                    return await publisher.fetchval(
                        "SELECT clinic.publish($1,$2,$3)", tenant, locked, revision
                    )

            pending = asyncio.create_task(publish())
            async with asyncio.timeout(10):
                while not await editor.fetchval(
                    "SELECT pg_backend_pid()=ANY(pg_blocking_pids($1))", publisher.get_server_pid()
                ):
                    if pending.done():
                        await pending
                        pytest.fail("Publication did not wait for the draft")
        assert await pending is None
        async with editor.transaction():
            await scope(editor, tenant, actor)
            assert (
                await editor.fetchval(
                    "SELECT revision FROM tariff_versions WHERE id=$1 AND status='draft'", locked
                )
                == revision + 1
            )
    finally:
        await editor.close()
        await publisher.close()


async def test_cancelled_invoice_has_only_one_replacement(database, billing):
    tenant, actor, version, item = billing
    db = await connect(database[0])
    try:
        async with db.transaction():
            await scope(db, tenant, actor)
            original = await draft(db, tenant, version)
            await db.fetchval(LINE, tenant, version, original, item, 50000, False)
            await db.execute("UPDATE bills SET status='finalized' WHERE id=$1", original)
            await db.execute(
                "UPDATE bills SET status='cancelled',cancel_reason='Correct patient' WHERE id=$1",
                original,
            )
            replace = """INSERT INTO bills(establishment_id,version_id,patient_name,replaces_bill_id)
                       VALUES ($1,$2,'Corrected',$3) RETURNING id"""
            replacement = await db.fetchval(replace, tenant, version, original)
            await db.fetchval(LINE, tenant, version, replacement, item, 50000, False)
            await db.execute("UPDATE bills SET status='finalized' WHERE id=$1", replacement)
            with pytest.raises(asyncpg.UniqueViolationError):
                async with db.transaction():
                    await db.fetchval(replace, tenant, version, original)
    finally:
        await db.close()


async def test_publish_wins_race_against_finalization(database, billing):
    tenant, actor, version, item = billing
    writer = await connect(database[0])
    desk = await connect(database[0])
    try:
        async with desk.transaction():
            await scope(desk, tenant, actor)
            bill = await draft(desk, tenant, version)
            await desk.fetchval(LINE, tenant, version, bill, item, 50000, False)
        async with writer.transaction():
            await scope(writer, tenant, actor)
            await writer.execute("SELECT clinic.publish($1)", tenant)

            async def finalize():
                async with desk.transaction():
                    await scope(desk, tenant, actor)
                    await desk.execute("UPDATE bills SET status='finalized' WHERE id=$1", bill)

            pending = asyncio.create_task(finalize())
            # Commit only after the finalizer has reached the version lock.
            async with asyncio.timeout(10):
                while not await writer.fetchval(
                    "SELECT pg_backend_pid()=ANY(pg_blocking_pids($1))", desk.get_server_pid()
                ):
                    if pending.done():
                        await pending
                        pytest.fail("Finalization did not wait for publication")
        with pytest.raises(asyncpg.CheckViolationError, match="Stale tariff"):
            await pending
    finally:
        await writer.close()
        await desk.close()
