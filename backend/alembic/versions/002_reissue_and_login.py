"""Keep reissues linear and release successful login reservations."""

from alembic import op

revision = "002"
down_revision = "001"


def upgrade() -> None:
    # Concurrent reissues must contend for the same key. Ordinary invoices
    # have a NULL predecessor, so this does not constrain their number.
    op.create_unique_constraint(
        "uq_bills_replacement", "bills", ["establishment_id", "replaces_bill_id"]
    )
    op.execute("""
        CREATE FUNCTION clinic.login_succeeded(k text, started timestamptz)
        RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
          UPDATE clinic.login_limits SET hits=hits-1
          WHERE key=k AND hits>0 AND expires_at BETWEEN started AND started+interval '5 minutes'
        $$
    """)
    op.execute("REVOKE ALL ON FUNCTION clinic.login_succeeded(text,timestamptz) FROM PUBLIC")
    op.execute(
        "GRANT EXECUTE ON FUNCTION clinic.login_succeeded(text,timestamptz) TO clinic_runtime"
    )


def downgrade() -> None:
    op.execute("DROP FUNCTION clinic.login_succeeded(text,timestamptz)")
    op.drop_constraint("uq_bills_replacement", "bills", type_="unique")
