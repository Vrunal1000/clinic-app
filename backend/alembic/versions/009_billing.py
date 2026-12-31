"""Scoped billing commands, consent and immutable print sources."""

from pathlib import Path

from alembic import op

revision = "009_billing"
down_revision = "008_poster_jobs"


def upgrade():
    sql = Path(__file__).with_suffix(".sql").read_text(encoding="utf-8")
    for statement in sql.split("\n-- next\n"):
        op.execute(statement)


def downgrade():
    # 008 cannot represent consent, emergency lines or their audit history.
    # Refuse a lossy rollback instead of silently dropping patient records.
    op.execute("""
        DO $$ BEGIN
          IF EXISTS (SELECT FROM estimates) OR EXISTS (SELECT FROM bill_items WHERE kind<>'tariff')
            OR EXISTS (SELECT FROM bills WHERE clinic_snapshot IS NOT NULL) THEN
            RAISE EXCEPTION 'Archive patient documents before downgrading billing';
          END IF;
        END $$
    """)
    for table in ("bills", "bill_items"):
        op.execute(f"DROP POLICY paid_plan ON {table}")
    for table in ("estimates", "estimate_lines"):
        op.execute(f"DROP POLICY tenant_read ON {table}")
    original = Path(__file__).with_name("001_integrity.sql").read_text(encoding="utf-8")
    for statement in original.split("\n-- next\n"):
        if statement.startswith(
            ("CREATE FUNCTION clinic.guard_bill(", "CREATE FUNCTION clinic.guard_line(")
        ):
            op.execute(statement.replace("CREATE FUNCTION", "CREATE OR REPLACE FUNCTION", 1))
    op.execute("DROP TRIGGER guard_estimate ON estimates")
    op.execute("DROP TRIGGER guard_estimate_line ON estimate_lines")
    for signature in (
        "patient_source(uuid,text,uuid)",
        "billing_command(uuid,text,uuid,jsonb)",
        "billing_lines(uuid,text,uuid)",
        "guard_estimate_line()",
        "guard_estimate()",
        "check_consent(uuid,uuid,uuid,uuid,uuid,text,text,integer,bigint)",
        "billing_cap(uuid,uuid,text,uuid,bigint)",
        "billing_name(text)",
        "current_tariff(uuid,uuid)",
        "billing_lock(uuid)",
        "billing_allowed(uuid)",
    ):
        op.execute(f"DROP FUNCTION clinic.{signature}")
    op.execute("""
        ALTER TABLE bill_items ALTER COLUMN tariff_item_id SET NOT NULL,
          DROP COLUMN kind, DROP COLUMN description, DROP COLUMN emergency_reason,
          DROP COLUMN estimate_line_id
    """)
    op.execute(
        "ALTER TABLE bills DROP COLUMN clinic_snapshot, DROP COLUMN idempotency_key, DROP COLUMN revision"
    )
    op.drop_table("estimate_lines")
    op.drop_table("estimates")
