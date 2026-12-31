"""Declarative PostgreSQL schema. All money is stored as integer paise."""

from datetime import date, datetime
from decimal import Decimal
from uuid import UUID

import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column


class Base(DeclarativeBase):
    type_annotation_map = {datetime: sa.DateTime(timezone=True)}


class Record:
    id: Mapped[UUID] = mapped_column(primary_key=True, server_default=sa.text("gen_random_uuid()"))
    created_at: Mapped[datetime] = mapped_column(server_default=sa.func.now())


class Owned(Record):
    establishment_id: Mapped[UUID] = mapped_column(sa.ForeignKey("establishments.id"), index=True)


class Names:
    name_en: Mapped[str] = mapped_column(sa.String(200))
    name_mr: Mapped[str] = mapped_column(sa.String(200), server_default="")
    name_hi: Mapped[str] = mapped_column(sa.String(200), server_default="")


class Localized:
    translations: Mapped[dict[str, dict]] = mapped_column(JSONB, server_default="{}")


def translation_locales():
    return sa.CheckConstraint(
        "jsonb_typeof(translations) = 'object' AND translations - ARRAY['mr','hi'] = '{}'::jsonb "
        "AND jsonb_typeof(translations->'mr') = 'object' "
        "AND jsonb_typeof(translations->'hi') = 'object'"
    )


class Establishment(Names, Localized, Record, Base):
    __tablename__ = "establishments"
    slug: Mapped[str] = mapped_column(sa.String(63), unique=True)
    custom_domain: Mapped[str | None] = mapped_column(sa.String(253), unique=True)
    domain_token: Mapped[UUID] = mapped_column(server_default=sa.text("gen_random_uuid()"))
    domain_verified_at: Mapped[datetime | None]
    facility_type: Mapped[str]
    medicine_system: Mapped[str]
    registration_status: Mapped[str] = mapped_column(server_default="applied")
    registration_number: Mapped[str | None]
    registration_issued_on: Mapped[date | None]
    registration_valid_until: Mapped[date | None]
    certificate_file_url: Mapped[str | None]
    address: Mapped[str] = mapped_column(server_default="")
    district: Mapped[str] = mapped_column(server_default="")
    municipal_body: Mapped[str] = mapped_column(server_default="")
    opening_hours: Mapped[str] = mapped_column(server_default="")
    phone: Mapped[str] = mapped_column(server_default="")
    whatsapp: Mapped[str] = mapped_column(server_default="")
    emergency_phone: Mapped[str] = mapped_column(server_default="")
    grievance_officer_name: Mapped[str] = mapped_column(server_default="")
    grievance_officer_contact: Mapped[str] = mapped_column(server_default="")
    grievance_instructions: Mapped[str] = mapped_column(server_default="")
    subscription_tier: Mapped[str] = mapped_column(server_default="starter")
    is_active: Mapped[bool] = mapped_column(server_default=sa.true())
    is_published: Mapped[bool] = mapped_column(server_default=sa.false())
    __table_args__ = (
        sa.CheckConstraint(
            "slug ~ '^[a-z0-9]([a-z0-9-]*[a-z0-9])?$' AND slug NOT IN "
            "('app','www','api','admin','mail','static','status','support','help','gov')"
        ),
        sa.CheckConstraint("custom_domain = lower(custom_domain)"),
        sa.CheckConstraint("subscription_tier IN ('starter','practice','hospital')"),
        translation_locales(),
        sa.CheckConstraint(
            "registration_issued_on IS NULL OR (registration_status <> 'applied' "
            "AND registration_issued_on <= registration_valid_until)"
        ),
        sa.CheckConstraint(
            "(registration_status = 'applied' AND certificate_file_url IS NULL "
            "AND registration_valid_until IS NULL) OR "
            "(registration_status IN ('permanent','provisional') AND "
            "length(trim(coalesce(registration_number,''))) > 0 AND registration_valid_until IS NOT NULL)"
        ),
    )


class User(Record, Base):
    __tablename__ = "users"
    email: Mapped[str] = mapped_column(sa.String(254), unique=True)
    hashed_password: Mapped[str]
    full_name: Mapped[str]
    role: Mapped[str]
    establishment_id: Mapped[UUID | None] = mapped_column(sa.ForeignKey("establishments.id"))
    is_active: Mapped[bool] = mapped_column(server_default=sa.true())
    __table_args__ = (
        sa.Index("ix_users_establishment_role", "establishment_id", "role"),
        sa.CheckConstraint("email = lower(trim(email))"),
        sa.CheckConstraint(
            "(role='superadmin' AND establishment_id IS NULL) OR "
            "(role IN ('clinic_owner','clinic_admin','staff') AND establishment_id IS NOT NULL)",
            name="users_check",
        ),
    )


class Practitioner(Localized, Owned, Base):
    __tablename__ = "practitioners"
    full_name: Mapped[str]
    qualifications: Mapped[str]
    council_name: Mapped[str]
    council_reg_number: Mapped[str]
    specialization: Mapped[str] = mapped_column(server_default="")
    consultation_timings: Mapped[list[dict]] = mapped_column(JSONB, server_default="[]")
    display_order: Mapped[int] = mapped_column(server_default="0")
    is_active: Mapped[bool] = mapped_column(server_default=sa.true())
    __table_args__ = (
        sa.UniqueConstraint("establishment_id", "council_name", "council_reg_number"),
        sa.Index("ix_doctor_order", "establishment_id", "display_order"),
        sa.CheckConstraint("jsonb_typeof(consultation_timings) = 'array' AND display_order >= 0"),
        translation_locales(),
    )


class TariffVersion(Owned, Base):
    __tablename__ = "tariff_versions"
    version: Mapped[int]
    revision: Mapped[int] = mapped_column(sa.BigInteger, server_default="0")
    status: Mapped[str] = mapped_column(server_default="draft")
    published_at: Mapped[datetime | None]
    __table_args__ = (
        sa.UniqueConstraint("establishment_id", "id"),
        sa.UniqueConstraint("establishment_id", "version"),
        sa.Index(
            "one_current_version",
            "establishment_id",
            "status",
            unique=True,
            postgresql_where=sa.text("status IN ('draft','published')"),
        ),
        sa.CheckConstraint("version > 0 AND status IN ('draft','published','superseded')"),
        sa.CheckConstraint("revision >= 0", name="nonnegative_revision"),
        sa.CheckConstraint("(status = 'draft') = (published_at IS NULL)"),
    )


def version_key():
    return sa.ForeignKeyConstraint(
        ["establishment_id", "version_id"],
        ["tariff_versions.establishment_id", "tariff_versions.id"],
    )


def inr(column: str):
    def read(row):
        value = getattr(row, column)
        return Decimal(value).scaleb(-2) if value is not None else None

    return property(read)


class TariffItem(Names, Owned, Base):
    standard_rate_inr = inr("standard_rate_paise")
    min_rate_inr = inr("min_rate_paise")
    max_rate_inr = inr("max_rate_paise")
    __tablename__ = "tariff_items"
    version_id: Mapped[UUID]
    category: Mapped[str]
    code: Mapped[str] = mapped_column(sa.String(40))
    description_en: Mapped[str] = mapped_column(server_default="")
    description_mr: Mapped[str] = mapped_column(server_default="")
    description_hi: Mapped[str] = mapped_column(server_default="")
    standard_rate_paise: Mapped[int] = mapped_column(sa.BigInteger)
    min_rate_paise: Mapped[int | None] = mapped_column(sa.BigInteger)
    max_rate_paise: Mapped[int | None] = mapped_column(sa.BigInteger)
    is_active: Mapped[bool] = mapped_column(server_default=sa.true())
    updated_at: Mapped[datetime] = mapped_column(
        server_default=sa.func.now(), server_onupdate=sa.FetchedValue()
    )
    __table_args__ = (
        version_key(),
        sa.UniqueConstraint("establishment_id", "version_id", "id"),
        sa.UniqueConstraint("version_id", "code"),
        sa.CheckConstraint(
            "category IN ('consultation','procedure','investigation','room','package')"
        ),
        sa.CheckConstraint("standard_rate_paise BETWEEN 0 AND 10000000000"),
        sa.CheckConstraint("min_rate_paise BETWEEN 0 AND standard_rate_paise"),
        sa.CheckConstraint("max_rate_paise BETWEEN standard_rate_paise AND 10000000000"),
    )


class Estimate(Owned, Base):
    __tablename__ = "estimates"
    version_id: Mapped[UUID]
    revision: Mapped[UUID] = mapped_column(
        server_default=sa.text("gen_random_uuid()"), server_onupdate=sa.FetchedValue()
    )
    patient_name: Mapped[str]
    patient_phone: Mapped[str] = mapped_column(server_default="")
    reason: Mapped[str]
    status: Mapped[str] = mapped_column(server_default="draft")
    number: Mapped[int | None] = mapped_column(sa.BigInteger)
    issued_at: Mapped[datetime | None]
    total_paise: Mapped[int] = mapped_column(sa.BigInteger, server_default="0")
    clinic_snapshot: Mapped[dict | None] = mapped_column(JSONB)
    decision_name: Mapped[str | None]
    relation: Mapped[str | None]
    method: Mapped[str | None]
    decided_at: Mapped[datetime | None]
    __table_args__ = (
        version_key(),
        sa.UniqueConstraint("establishment_id", "version_id", "id"),
        sa.UniqueConstraint("establishment_id", "number"),
        sa.CheckConstraint("status IN ('draft','issued','consented','declined')"),
        sa.CheckConstraint("length(trim(patient_name)) BETWEEN 1 AND 160"),
        sa.CheckConstraint("length(patient_phone)<=30"),
        sa.CheckConstraint("length(trim(reason)) BETWEEN 1 AND 1000"),
        sa.CheckConstraint("method IN ('signed_screen','signed_paper')"),
    )


class EstimateLine(Owned, Base):
    __tablename__ = "estimate_lines"
    version_id: Mapped[UUID]
    estimate_id: Mapped[UUID]
    tariff_item_id: Mapped[UUID | None]
    description: Mapped[str]
    quantity: Mapped[int]
    unit_price_paise: Mapped[int] = mapped_column(sa.BigInteger)
    __table_args__ = (
        sa.ForeignKeyConstraint(
            ["establishment_id", "version_id", "estimate_id"],
            ["estimates.establishment_id", "estimates.version_id", "estimates.id"],
        ),
        sa.ForeignKeyConstraint(
            ["establishment_id", "version_id", "tariff_item_id"],
            ["tariff_items.establishment_id", "tariff_items.version_id", "tariff_items.id"],
        ),
        sa.UniqueConstraint("establishment_id", "version_id", "id"),
        sa.Index("ix_estimate_parent", "establishment_id", "estimate_id"),
        sa.CheckConstraint("length(trim(description)) BETWEEN 1 AND 200"),
        sa.CheckConstraint("quantity BETWEEN 1 AND 10000"),
        sa.CheckConstraint("unit_price_paise BETWEEN 0 AND 10000000000"),
    )


class Bill(Owned, Base):
    total_amount = inr("total_paise")
    __tablename__ = "bills"
    invoice_number: Mapped[int | None] = mapped_column(sa.BigInteger)
    version_id: Mapped[UUID]
    revision: Mapped[UUID] = mapped_column(
        server_default=sa.text("gen_random_uuid()"), server_onupdate=sa.FetchedValue()
    )
    patient_name: Mapped[str]
    patient_phone: Mapped[str] = mapped_column(server_default="")
    status: Mapped[str] = mapped_column(server_default="draft")
    total_paise: Mapped[int] = mapped_column(sa.BigInteger, server_default="0")
    finalized_at: Mapped[datetime | None]
    cancel_reason: Mapped[str | None]
    replaces_bill_id: Mapped[UUID | None]
    clinic_snapshot: Mapped[dict | None] = mapped_column(JSONB)
    idempotency_key: Mapped[UUID | None]
    __table_args__ = (
        version_key(),
        sa.UniqueConstraint("establishment_id", "idempotency_key", name="uq_finalize_key"),
        sa.UniqueConstraint("establishment_id", "invoice_number"),
        sa.UniqueConstraint("establishment_id", "replaces_bill_id", name="uq_bills_replacement"),
        sa.UniqueConstraint("establishment_id", "id"),
        sa.UniqueConstraint("establishment_id", "version_id", "id"),
        sa.ForeignKeyConstraint(
            ["establishment_id", "replaces_bill_id"], ["bills.establishment_id", "bills.id"]
        ),
        sa.Index("ix_recent_bills", "establishment_id", "created_at"),
        sa.CheckConstraint("status IN ('draft','finalized','cancelled') AND total_paise >= 0"),
        sa.CheckConstraint("length(trim(patient_name)) BETWEEN 1 AND 160"),
    )


class BillItem(Owned, Base):
    billed_rate_inr = inr("billed_rate_paise")
    published_rate_inr = inr("published_rate_paise")
    __tablename__ = "bill_items"
    bill_id: Mapped[UUID]
    version_id: Mapped[UUID]
    tariff_item_id: Mapped[UUID | None]
    kind: Mapped[str] = mapped_column(server_default="tariff")
    description: Mapped[str] = mapped_column(server_default=sa.FetchedValue())
    estimate_line_id: Mapped[UUID | None]
    emergency_reason: Mapped[str | None]
    quantity: Mapped[int] = mapped_column(server_default="1")
    billed_rate_paise: Mapped[int] = mapped_column(sa.BigInteger)
    published_rate_paise: Mapped[int] = mapped_column(
        sa.BigInteger, server_default=sa.FetchedValue()
    )
    extra_consent_obtained: Mapped[bool] = mapped_column(server_default=sa.false())
    consent_reason: Mapped[str | None]
    __table_args__ = (
        sa.ForeignKeyConstraint(
            ["establishment_id", "version_id", "bill_id"],
            ["bills.establishment_id", "bills.version_id", "bills.id"],
        ),
        sa.ForeignKeyConstraint(
            ["establishment_id", "version_id", "tariff_item_id"],
            ["tariff_items.establishment_id", "tariff_items.version_id", "tariff_items.id"],
        ),
        sa.ForeignKeyConstraint(
            ["establishment_id", "version_id", "estimate_line_id"],
            ["estimate_lines.establishment_id", "estimate_lines.version_id", "estimate_lines.id"],
        ),
        sa.Index("ix_bill_consent", "establishment_id", "estimate_line_id"),
        sa.Index("ix_bill_items_parent", "establishment_id", "bill_id"),
        sa.Index("ix_bill_items_tariff", "tariff_item_id"),
        sa.CheckConstraint(
            "quantity BETWEEN 1 AND 10000 AND billed_rate_paise BETWEEN 0 AND published_rate_paise"
        ),
        sa.CheckConstraint("NOT extra_consent_obtained AND consent_reason IS NULL"),
        sa.CheckConstraint(
            "(kind='tariff' AND tariff_item_id IS NOT NULL AND estimate_line_id IS NULL AND emergency_reason IS NULL) OR "
            "(kind='additional' AND tariff_item_id IS NULL AND estimate_line_id IS NOT NULL AND emergency_reason IS NULL) OR "
            "(kind='emergency' AND tariff_item_id IS NULL AND estimate_line_id IS NULL AND emergency_reason IS NOT NULL "
            "AND length(trim(emergency_reason)) BETWEEN 1 AND 1000)",
            name="line_kind",
        ),
    )


class AuditLog(Record, Base):
    __tablename__ = "audit_log"
    establishment_id: Mapped[UUID | None] = mapped_column(index=True)
    actor_id: Mapped[UUID | None]
    action: Mapped[str]
    entity: Mapped[str]
    entity_id: Mapped[UUID]


from .appointments import Appointment as Appointment  # noqa: E402
