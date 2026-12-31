from datetime import date, datetime
from decimal import Decimal
from typing import Annotated, Literal
from uuid import UUID

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    SecretStr,
    create_model,
    field_validator,
    model_validator,
    with_config,
)
from typing_extensions import TypedDict

from app.services.hosts import RESERVED

Role = Literal["superadmin", "clinic_owner", "clinic_admin", "staff"]
Tier = Literal["starter", "practice", "hospital"]
Text = Annotated[str, Field(min_length=1, max_length=200)]
Email = Annotated[str, Field(min_length=10, max_length=254, pattern=r"^[^\s@]+@[^\s@]+\.[^\s@]+$")]
Money = Annotated[Decimal, Field(ge=0, le=100_000_000, decimal_places=2)]


class Input(BaseModel):
    model_config = ConfigDict(
        extra="forbid",
        str_strip_whitespace=True,
        str_max_length=1000,
        json_schema_serialization_defaults_required=True,
    )


class Login(Input):
    email: Email
    password: SecretStr = Field(min_length=1, max_length=128)


class Token(BaseModel):
    access_token: str
    token_type: Literal["bearer"] = "bearer"
    expires_in: int


class UserRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    full_name: str
    email: str
    role: Role
    establishment_id: UUID | None


Locale = Literal["mr", "hi"]
TranslationText = Annotated[str, Field(max_length=200)]
# The enclosing model marks serialized defaults required; a sparse TypedDict has no defaults.
TRANSLATION_CONFIG = Input.model_config | {"json_schema_extra": {"required": []}}


@with_config(TRANSLATION_CONFIG)
class ProfileTranslation(TypedDict, total=False):
    address: str
    district: str
    municipal_body: str
    opening_hours: str
    grievance_officer_name: str
    grievance_instructions: str
    medicine_system: TranslationText
    facility_type: TranslationText


class Profile(Input):
    name_en: Text
    name_mr: str = Field("", max_length=200)
    name_hi: str = Field("", max_length=200)
    facility_type: Text
    medicine_system: Text
    registration_status: Literal["applied", "provisional", "permanent"] = "applied"
    registration_number: Text | None = None
    registration_issued_on: date | None = None
    registration_valid_until: date | None = None
    certificate_file_url: str | None = Field(None, pattern=r"^https://[^\s/]+/.*$")
    address: str = ""
    district: str = ""
    municipal_body: str = ""
    opening_hours: str = ""
    phone: str = Field("", max_length=30)
    whatsapp: str = Field("", max_length=30, pattern=r"^(?:\+?[1-9](?:[ -]?[0-9]){9,14})?$")
    emergency_phone: str = Field("", max_length=30)
    grievance_officer_name: str = ""
    grievance_officer_contact: str = ""
    grievance_instructions: str = ""
    translations: dict[Locale, ProfileTranslation] = Field(default_factory=dict)

    @model_validator(mode="after")
    def validate_registration(self):
        if self.registration_status == "applied":
            if (
                self.certificate_file_url
                or self.registration_issued_on
                or self.registration_valid_until
            ):
                raise ValueError("An application is not a registration")
        elif not self.registration_number or not self.registration_valid_until:
            raise ValueError("An issued registration requires its number and validity")
        elif (
            self.registration_issued_on
            and self.registration_issued_on > self.registration_valid_until
        ):
            raise ValueError("Registration issue date cannot follow its expiry")
        return self


class PublicEstablishment(Profile):
    slug: str
    certificate_type: Literal["application/pdf", "image/png", "image/jpeg"] | None = None


class EstablishmentWrite(Profile):
    custom_domain: str | None = None
    subscription_tier: Tier = "starter"
    is_active: bool = True
    is_published: bool = False


class EstablishmentCreate(EstablishmentWrite):
    slug: str = Field(max_length=63, pattern=r"^[a-z0-9]([a-z0-9-]*[a-z0-9])?$")
    owner_name: Text
    owner_email: Email
    owner_password: SecretStr = Field(min_length=8, max_length=128)

    @field_validator("slug")
    @classmethod
    def available_slug(cls, value):
        if value in RESERVED:
            raise ValueError("Reserved slug")
        return value

    @field_validator("owner_password")
    @classmethod
    def strong_password(cls, secret):
        password = secret.get_secret_value()
        if not all(
            any(check(c) for c in password)
            for check in (str.islower, str.isupper, str.isdigit, lambda c: not c.isalnum())
        ):
            raise ValueError("Use upper and lowercase letters, digits and a special character")
        return secret


class EstablishmentRead(EstablishmentWrite):
    id: UUID
    slug: str
    domain_verified_at: datetime | None


class Slot(Input):
    days: Text
    hours: Text


Timings = Annotated[list[Slot], Field(max_length=21)]


@with_config(TRANSLATION_CONFIG)
class PractitionerTranslation(TypedDict, total=False):
    full_name: TranslationText
    qualifications: TranslationText
    council_name: TranslationText
    specialization: str
    consultation_timings: Timings


class PublicPractitioner(Input):
    full_name: Text
    qualifications: Text
    council_name: Text
    council_reg_number: Text
    specialization: str = ""
    consultation_timings: Timings = Field(default_factory=list)
    translations: dict[Locale, PractitionerTranslation] = Field(default_factory=dict)
    display_order: int = Field(0, ge=0, le=10000)


class PractitionerWrite(PublicPractitioner):
    is_active: bool = True


class PractitionerRead(PractitionerWrite):
    id: UUID
    establishment_id: UUID


class TariffAdminChange(Input):
    email: Email
    enabled: bool = Field(strict=True)


class TariffPublish(Input):
    draft_id: UUID
    revision: int = Field(strict=True, ge=0, le=2**63 - 1)


class PublicTariff(Input):
    category: Literal["consultation", "procedure", "investigation", "room", "package"]
    code: str = Field(min_length=1, max_length=40)
    name_en: Text
    name_mr: str = Field("", max_length=200)
    name_hi: str = Field("", max_length=200)
    description_en: str = ""
    description_mr: str = ""
    description_hi: str = ""
    standard_rate_inr: Money


class TariffWrite(PublicTariff):
    min_rate_inr: Money | None = None
    max_rate_inr: Money | None = None
    is_active: bool = True

    @model_validator(mode="after")
    def in_range(self):
        if self.min_rate_inr is not None and self.min_rate_inr > self.standard_rate_inr:
            raise ValueError("Minimum exceeds standard rate")
        if self.max_rate_inr is not None and self.max_rate_inr < self.standard_rate_inr:
            raise ValueError("Maximum below standard rate")
        return self

    def columns(self) -> dict:
        data = self.model_dump()
        for prefix in ("standard", "min", "max"):
            value = data.pop(f"{prefix}_rate_inr")
            data[f"{prefix}_rate_paise"] = int(value * 100) if value is not None else None
        return data


class TariffRead(TariffWrite):
    id: UUID
    establishment_id: UUID
    version_id: UUID
    updated_at: datetime


class Compliance(BaseModel):
    registration_status: Literal["applied", "expired", "valid"]
    translations_complete: bool


class Storefront(BaseModel):
    establishment: PublicEstablishment
    practitioners: list[PublicPractitioner]
    tariffs: list[PublicTariff]
    tariff_version: int | None
    published_at: datetime | None
    compliance: Compliance


class Page[T](BaseModel):
    items: list[T]
    next_cursor: UUID | None


def partial(model):
    """Omitted fields are ignored. Revalidate the merged model before the write."""
    return create_model(
        model.__name__.replace("Write", "Patch"),
        __base__=Input,
        **{key: (field.rebuild_annotation(), None) for key, field in model.model_fields.items()},
    )


EstablishmentPatch = partial(EstablishmentWrite)
PractitionerPatch = partial(PractitionerWrite)
TariffPatch = partial(TariffWrite)
