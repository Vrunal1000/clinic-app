from decimal import Decimal

import pytest


def test_models():
    from app.models import Base

    assert {
        "users",
        "establishments",
        "practitioners",
        "tariff_versions",
        "tariff_items",
        "bills",
        "bill_items",
        "audit_log",
    } <= Base.metadata.tables.keys()


@pytest.mark.parametrize(
    "raw,expected",
    [
        ("DR-Deshmukh.Localhost.:3000", "dr-deshmukh.localhost"),
        ("Clinic.Example.Test", "clinic.example.test"),
    ],
)
def test_host(raw, expected):
    from app.services.hosts import normalize_host

    assert normalize_host(raw) == expected


@pytest.mark.parametrize(
    "raw",
    [
        "",
        "foo..test",
        "https://foo.test",
        "a:99999",
        "x@x.com",
        "a.test/b",
        "-bad.example",
        "evil.test,app.localhost",
    ],
)
def test_invalid_host(raw):
    from app.services.hosts import normalize_host

    with pytest.raises(ValueError):
        normalize_host(raw)


def test_prices():
    from app.schemas import TariffWrite

    data = dict(
        category="investigation",
        code="LAB1",
        name_en="Glucose",
        standard_rate_inr="100.05",
        min_rate_inr="75",
        max_rate_inr="125",
    )
    assert TariffWrite(**data).standard_rate_inr == Decimal("100.05")
    for update in (
        {"max_rate_inr": "100"},
        {"standard_rate_inr": "100.055"},
        {"min_rate_inr": "-1"},
        {"establishment_id": "not-accepted"},
    ):
        with pytest.raises(ValueError):
            TariffWrite(**(data | update))


def test_session_requires_valid_lifetime_and_audience():
    from uuid import uuid4

    import jwt
    from fastapi import HTTPException

    from app.core.config import settings
    from app.core.security import AUDIENCE, ISSUER, subject, token_for

    uid = uuid4()
    assert subject(token_for(uid).access_token) == uid
    claims = {"sub": str(uid), "iss": ISSUER, "aud": AUDIENCE, "iat": 1, "exp": 2}
    for values in (claims, claims | {"aud": "other-app", "exp": 4102444800}):
        token = jwt.encode(values, settings.jwt_secret.get_secret_value(), algorithm="HS256")
        with pytest.raises(HTTPException) as exc:
            subject(token)
        assert exc.value.status_code == 401


async def test_seed_refuses_nonlocal_target():
    from scripts.seed_demo import seed

    with pytest.raises(ValueError, match="Only local"):
        await seed("postgresql+asyncpg://clinic_migrator@db.example.test/clinic", "")
