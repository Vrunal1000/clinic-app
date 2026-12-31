"""Private on-demand posters, independent of the automatic public rate card."""

from pathlib import Path

from alembic import op

revision = "008_poster_jobs"
down_revision = "007_appointments"


def upgrade():
    for statement in (
        Path(__file__).with_suffix(".sql").read_text(encoding="utf-8").split("-- next")
    ):
        op.execute(statement)


def downgrade():
    op.execute("DROP FUNCTION clinic.finish_document(uuid,uuid,boolean)")
    op.execute("DROP FUNCTION clinic.claim_document()")
    op.execute("DROP FUNCTION clinic.recover_document(uuid,uuid)")
    op.execute("DROP FUNCTION clinic.request_document(uuid,text,text,text)")
    op.execute("DROP FUNCTION clinic.poster_source(uuid,text)")
    op.execute("DROP TABLE clinic.poster_jobs")
