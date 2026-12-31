"""Private import staging, quota and version-pinned poster outbox."""

from pathlib import Path

from alembic import op

revision = "004"
down_revision = "003"


def upgrade():
    sql = Path(__file__).with_suffix(".sql").read_text(encoding="utf-8")
    for statement in sql.split("-- next"):
        op.execute(statement)


def downgrade():
    op.execute("DROP TRIGGER refresh_poster ON establishments")
    op.execute("DROP FUNCTION clinic.refresh_poster()")
    op.execute("DROP TRIGGER queue_poster ON tariff_versions")
    op.execute("DROP FUNCTION clinic.queue_poster()")
    op.execute("DROP FUNCTION clinic.claim_job(text)")
    op.execute("DROP FUNCTION clinic.finish_job(uuid,uuid,text,text,jsonb)")
    op.execute("DROP FUNCTION clinic.expire_imports()")
    op.execute("DROP TABLE clinic.import_rows, clinic.tariff_jobs, clinic.import_usage")
