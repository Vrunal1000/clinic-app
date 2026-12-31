"""Localize published clinic and practitioner details without exposing private fields."""

from pathlib import Path

import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import JSONB

from alembic import op

revision = "005_storefront"
down_revision = "004"


def upgrade() -> None:
    for column in ("opening_hours", "whatsapp", "grievance_instructions"):
        op.add_column(
            "establishments", sa.Column(column, sa.String(), nullable=False, server_default="")
        )
    op.add_column("establishments", sa.Column("registration_issued_on", sa.Date()))
    op.create_check_constraint(
        "registration_issue_order",
        "establishments",
        "registration_issued_on IS NULL OR (registration_status <> 'applied' "
        "AND registration_issued_on <= registration_valid_until)",
    )
    for table in ("establishments", "practitioners"):
        op.add_column(
            table, sa.Column("translations", JSONB(), nullable=False, server_default="{}")
        )
        op.create_check_constraint(
            f"{table}_translation_locales",
            table,
            "jsonb_typeof(translations) = 'object' AND translations - ARRAY['mr','hi'] = '{}'::jsonb "
            "AND jsonb_typeof(translations->'mr') = 'object' "
            "AND jsonb_typeof(translations->'hi') = 'object'",
        )
    # CREATE OR REPLACE retains the existing runtime-only EXECUTE grant.
    op.execute(Path(__file__).with_suffix(".sql").read_text(encoding="utf-8"))


def downgrade() -> None:
    original = Path(__file__).with_name("001_access.sql").read_text(encoding="utf-8")
    storefront = next(
        statement
        for statement in original.split("\n-- next\n")
        if statement.startswith("CREATE FUNCTION clinic.storefront(")
    )
    op.execute(storefront.replace("CREATE FUNCTION", "CREATE OR REPLACE FUNCTION", 1))
    op.drop_column("practitioners", "translations")
    for column in (
        "translations",
        "registration_issued_on",
        "opening_hours",
        "whatsapp",
        "grievance_instructions",
    ):
        op.drop_column("establishments", column)
