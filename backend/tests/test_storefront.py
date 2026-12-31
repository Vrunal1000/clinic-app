import json
from uuid import uuid4, uuid5

import asyncpg
import pytest
import pytest_asyncio
from pydantic import ValidationError

from app.core.security import token_for
from app.schemas import (
    EstablishmentPatch,
    EstablishmentWrite,
    PractitionerPatch,
    PublicEstablishment,
)
from scripts.seed_demo import SECOND_OWNER, SECOND_SLUG, SECOND_TENANT, SLUG, TENANT, seed

PROFILE = {"name_en": "Clinic", "facility_type": "Clinic", "medicine_system": "Allopathy"}


def test_partial_translations_and_legacy_defaults():
    profile = PublicEstablishment(slug="demo", **PROFILE)
    assert profile.translations == {}
    assert profile.opening_hours == profile.whatsapp == profile.grievance_instructions == ""
    assert profile.registration_issued_on is profile.certificate_type is None
    schema = PublicEstablishment.model_json_schema(mode="serialization")
    assert not schema["$defs"]["ProfileTranslation"].get("required")
    localized = {"mr": {"district": "पुणे"}, "hi": {"opening_hours": "सुबह ९ बजे"}}
    assert EstablishmentPatch(translations=localized).model_dump(exclude_unset=True) == {
        "translations": localized
    }
    slot = {"days": "सोमवार", "hours": "९–१०"}
    doctor = {"mr": {"consultation_timings": [slot]}}
    assert PractitionerPatch(translations=doctor).model_dump(exclude_unset=True) == {
        "translations": doctor
    }


@pytest.mark.parametrize(
    "schema,values",
    [
        (EstablishmentPatch, {"translations": {"en": {"address": "Other"}}}),
        (EstablishmentPatch, {"translations": {"hi": {"phone": "123"}}}),
        (EstablishmentPatch, {"translations": {"mr": {"address": "x" * 1001}}}),
        (EstablishmentPatch, {"certificate_type": "application/pdf"}),
        (EstablishmentPatch, {"whatsapp": "https://example.test"}),
        (PractitionerPatch, {"translations": {"mr": {"council_reg_number": "Other"}}}),
        (PractitionerPatch, {"translations": {"mr": {"consultation_timings": [{}]}}}),
    ],
)
def test_reject_unrecognized_or_invalid_public_fields(schema, values):
    with pytest.raises(ValidationError):
        schema.model_validate(values)


def test_registration_issue_date_must_match_registration():
    values = PROFILE | {"registration_issued_on": "2026-01-01"}
    with pytest.raises(ValidationError):
        EstablishmentWrite(**values)
    with pytest.raises(ValidationError):
        EstablishmentWrite(
            **values,
            registration_status="permanent",
            registration_number="TEST",
            registration_valid_until="2025-12-31",
        )


@pytest_asyncio.fixture(scope="module", loop_scope="module")
async def seeded(database):
    await seed(database[1], "Test!" + uuid4().hex)


async def resolve(client, slug):
    response = await client.get(
        "public/establishments/resolve", params={"host": slug + ".localhost"}
    )
    assert response.status_code == 200, response.text
    return response.json()


async def test_multilingual_and_expired_sites_are_distinct(client, seeded):
    site = await resolve(client, SLUG)
    profile = site["establishment"]
    assert site["compliance"] == {"registration_status": "valid", "translations_complete": True}
    assert profile["whatsapp"] and profile["whatsapp"] != profile["phone"]
    for language in ("mr", "hi"):
        assert profile["translations"][language]["grievance_instructions"]
        for doctor in site["practitioners"]:
            assert doctor["translations"][language]["consultation_timings"][0]["days"]
            assert "establishment_id" not in doctor

    second = await resolve(client, SECOND_SLUG)
    assert second["compliance"] == {
        "registration_status": "expired",
        "translations_complete": False,
    }
    assert second["establishment"]["slug"] == SECOND_SLUG
    assert second["establishment"]["certificate_file_url"] is None
    assert second["establishment"]["certificate_type"] is None
    assert [row["code"] for row in second["tariffs"]] == ["FAM-01"]
    assert all(row["code"] != "FAM-01" for row in site["tariffs"])
    owner = token_for(uuid5(SECOND_TENANT, SECOND_OWNER[0])).access_token
    headers = {"Authorization": "Bearer " + owner}
    result = await client.get(f"establishments/{SECOND_TENANT}", headers=headers)
    assert result.status_code == 200, result.text
    assert result.json()["certificate_file_url"].startswith("https://")
    assert "certificate_type" not in result.json()
    for field in ("registration_number", "registration_issued_on", "registration_valid_until"):
        assert second["establishment"][field]
        assert second["establishment"][field] == result.json()[field]
    assert (await client.get(f"establishments/{TENANT}", headers=headers)).status_code == 404


async def test_owner_can_publish_partial_translations_immediately(client, seeded):
    owner = token_for(uuid5(SECOND_TENANT, SECOND_OWNER[0])).access_token
    headers = {"Authorization": "Bearer " + owner}
    staff = token_for(uuid5(TENANT, "staff@deshmukh.test")).access_token
    staff_headers = {"Authorization": "Bearer " + staff}
    doctor = (await client.get("practitioners", headers=headers)).json()["items"][0]
    before = await resolve(client, SECOND_SLUG)
    profile = before["establishment"]
    updates = {
        f"establishments/{SECOND_TENANT}": (
            profile,
            {"hi": {"opening_hours": "सुबह १० से दोपहर २ बजे तक"}},
        ),
        f"practitioners/{doctor['id']}": (doctor, {"hi": {"full_name": "डॉ. मीरा पाटील"}}),
    }
    try:
        for path, (previous, translation) in updates.items():
            patch = {"translations": previous["translations"] | translation}
            staff_path = path.replace(str(SECOND_TENANT), str(TENANT))
            assert (
                await client.patch(staff_path, headers=staff_headers, json=patch)
            ).status_code == 403
            result = await client.patch(path, headers=headers, json=patch)
            assert result.status_code == 200, result.text
            assert result.json()["translations"] == patch["translations"]
        after = await resolve(client, SECOND_SLUG)
        assert after["establishment"]["translations"]["hi"]["opening_hours"]
        assert after["practitioners"][0]["translations"]["hi"]["full_name"] == "डॉ. मीरा पाटील"
        assert after["tariff_version"] == before["tariff_version"]
    finally:
        for path, (previous, _) in updates.items():
            await client.patch(
                path, headers=headers, json={"translations": previous["translations"]}
            )


async def test_translation_completeness_tracks_visible_content(database, seeded):
    db = await asyncpg.connect(database[1].replace("postgresql+asyncpg:", "postgresql:"))

    async def complete():
        site = await db.fetchval("SELECT clinic.storefront($1,'localhost')", SLUG + ".localhost")
        return json.loads(site)["compliance"]["translations_complete"]

    tx = db.transaction()
    await tx.start()
    try:
        await db.execute(
            """UPDATE tariff_items SET description_hi='' WHERE establishment_id=$1 AND version_id
               IN (SELECT id FROM tariff_versions WHERE status='draft')""",
            TENANT,
        )
        assert await complete()
        await db.execute(
            """UPDATE practitioners SET translations=translations #- '{hi,consultation_timings}'
               WHERE establishment_id=$1""",
            TENANT,
        )
        assert not await complete()
        await db.execute(
            "UPDATE practitioners SET is_active=false WHERE establishment_id=$1", TENANT
        )
        assert await complete()
        await db.execute(
            "UPDATE establishments SET translations=translations #- '{mr,address}' WHERE id=$1",
            TENANT,
        )
        assert not await complete()
        await db.execute(
            """UPDATE establishments SET address='', translations=translations #- '{hi,address}'
               WHERE id=$1""",
            TENANT,
        )
        assert await complete()
        await db.execute(
            "SELECT set_config('app.user_id',$1,true),set_config('app.tenant_id',$2,true)",
            str(uuid5(TENANT, "owner@deshmukh.test")),
            str(TENANT),
        )
        await db.execute("SELECT clinic.publish($1)", TENANT)
        assert not await complete()
    finally:
        await tx.rollback()
        await db.close()
