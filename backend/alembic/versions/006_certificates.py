"""Owner-managed certificates and public reads of the current worker-built rate card."""

from pathlib import Path

from alembic import op

revision = "006_certificates"
down_revision = "005_storefront"


def upgrade():
    sql = Path(__file__).with_suffix(".sql").read_text(encoding="utf-8")
    for statement in sql.split("-- next"):
        op.execute(statement)


def downgrade():
    op.execute("DROP FUNCTION clinic.public_rate_card(text,text)")
    op.execute("DROP FUNCTION clinic.public_certificate(text,text)")
    op.execute("DROP TRIGGER invalidate_documents ON establishments")
    op.execute("DROP FUNCTION clinic.invalidate_documents()")
    op.execute("DROP TRIGGER limit_poster ON clinic.tariff_jobs")
    op.execute("DROP FUNCTION clinic.limit_poster()")
    op.execute("DROP TABLE clinic.certificates")
