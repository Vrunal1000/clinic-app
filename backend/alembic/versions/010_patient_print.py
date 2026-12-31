"""Short-lived print jobs referencing issued records, never containing clinical data."""

from pathlib import Path

from alembic import op

revision = "010_patient_print"
down_revision = "009_billing"


def upgrade():
    sql = Path(__file__).with_suffix(".sql").read_text(encoding="utf-8")
    for statement in sql.split("\n-- next\n"):
        op.execute(statement)


def downgrade():
    op.execute("REVOKE USAGE ON SCHEMA clinic FROM clinic_print")
    for signature in (
        "request_patient_print(uuid,text,uuid,text)",
        "claim_patient_print()",
        "load_patient_print(uuid,uuid)",
        "finish_patient_print(uuid,uuid,boolean)",
        "recover_patient_print(uuid,uuid)",
        "patient_print_current(clinic.patient_jobs)",
        "own_poster(uuid,uuid)",
    ):
        op.execute(f"DROP FUNCTION clinic.{signature}")
    op.execute("DROP TABLE clinic.patient_jobs")
