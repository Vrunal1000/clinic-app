"""Delegate tariff management and serialize edits against versioned publication."""

from pathlib import Path

import sqlalchemy as sa

from alembic import op

revision = "003"
down_revision = "002"

FUNCTIONS = (
    "clinic.tariff_manager(uuid)",
    "clinic.set_tariff_admin(uuid,text,boolean)",
    "clinic.lock_draft(uuid)",
    "clinic.publish(uuid,uuid,bigint)",
)


def role_constraint(roles: str) -> None:
    op.drop_constraint("users_check", "users", type_="check")
    op.create_check_constraint(
        "users_check",
        "users",
        "(role='superadmin' AND establishment_id IS NULL) OR "
        f"(role IN ({roles}) AND establishment_id IS NOT NULL)",
    )


def upgrade() -> None:
    role_constraint("'clinic_owner','clinic_admin','staff'")
    op.add_column(
        "tariff_versions",
        sa.Column("revision", sa.BigInteger(), nullable=False, server_default="0"),
    )
    op.create_check_constraint("nonnegative_revision", "tariff_versions", "revision >= 0")
    op.execute("""
        CREATE FUNCTION clinic.tariff_manager(t uuid) RETURNS boolean
        LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
          SELECT clinic.member(t) AND EXISTS (
            SELECT FROM public.users WHERE id=clinic.actor() AND establishment_id=t
              AND role IN ('clinic_owner','clinic_admin'))
        $$
    """)
    # Versions remain SELECT-only for clinic_runtime; only scoped functions modify them.
    op.execute("""
        ALTER POLICY tenant_write ON tariff_items
          USING (clinic.tariff_manager(establishment_id))
          WITH CHECK (clinic.tariff_manager(establishment_id))
    """)
    op.execute("""
        CREATE FUNCTION clinic.set_tariff_admin(t uuid, login text, enabled boolean)
        RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
        DECLARE target public.users; desired text := CASE WHEN enabled THEN 'clinic_admin' ELSE 'staff' END;
        BEGIN
          IF clinic.member(t,true) IS NOT TRUE OR enabled IS NULL THEN
            RAISE EXCEPTION 'Owner required' USING ERRCODE='42501';
          END IF;
          SELECT * INTO target FROM public.users WHERE establishment_id=t AND is_active
            AND email=lower(trim(login)) AND role IN ('staff','clinic_admin') FOR UPDATE;
          IF NOT FOUND THEN RETURN false; END IF;
          IF target.role<>desired THEN
            UPDATE public.users SET role=desired WHERE id=target.id;
            INSERT INTO public.audit_log(establishment_id,actor_id,action,entity,entity_id)
            VALUES (t,clinic.actor(),CASE WHEN enabled THEN 'GRANT_TARIFF_ADMIN'
                     ELSE 'REVOKE_TARIFF_ADMIN' END,'users',target.id);
          END IF;
          RETURN true;
        END $$
    """)
    op.execute("""
        CREATE FUNCTION clinic.lock_draft(t uuid) RETURNS uuid
        LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
        DECLARE locked uuid;
        BEGIN
          IF clinic.tariff_manager(t) IS NOT TRUE THEN
            RAISE EXCEPTION 'Tariff manager required' USING ERRCODE='42501';
          END IF;
          SELECT id INTO locked FROM public.tariff_versions
            WHERE establishment_id=t AND status='draft' FOR UPDATE;
          RETURN locked;
        END $$
    """)
    # The version update replaces the old FOR SHARE check, so bulk writes and
    # manual edits invalidate the same token and roll it back on failure.
    op.execute("""
        CREATE OR REPLACE FUNCTION clinic.guard_item() RETURNS trigger
        LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
        BEGIN
          IF TG_OP='UPDATE' AND (NEW.establishment_id,NEW.version_id,NEW.id) IS DISTINCT FROM
              (OLD.establishment_id,OLD.version_id,OLD.id) THEN
            RAISE EXCEPTION 'Cannot move a tariff item' USING ERRCODE='23514';
          END IF;
          UPDATE public.tariff_versions SET revision=revision+1
            WHERE id=coalesce(NEW.version_id,OLD.version_id)
              AND establishment_id=coalesce(NEW.establishment_id,OLD.establishment_id)
              AND status='draft';
          IF NOT FOUND THEN RAISE EXCEPTION 'Tariff is immutable' USING ERRCODE='23514'; END IF;
          IF TG_OP='DELETE' THEN RETURN OLD; END IF;
          NEW.updated_at:=now();
          RETURN NEW;
        END $$
    """)
    op.execute("""
        CREATE FUNCTION clinic.publish(t uuid, expected_id uuid, expected_revision bigint)
        RETURNS int LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
        DECLARE d public.tariff_versions; next_id uuid;
        BEGIN
          IF clinic.tariff_manager(t) IS NOT TRUE THEN
            RAISE EXCEPTION 'Tariff manager required' USING ERRCODE='42501';
          END IF;
          -- Lock by immutable identity, not status: a concurrent identical call
          -- must observe the committed publication even after it is superseded.
          SELECT * INTO d FROM public.tariff_versions
            WHERE establishment_id=t AND id=expected_id FOR UPDATE;
          IF NOT FOUND OR d.revision IS DISTINCT FROM expected_revision THEN RETURN NULL; END IF;
          IF d.status<>'draft' THEN RETURN d.version; END IF;
          IF NOT EXISTS(SELECT FROM public.tariff_items WHERE version_id=d.id AND is_active)
            OR EXISTS(SELECT FROM public.tariff_items WHERE version_id=d.id AND is_active
              AND (trim(name_en)='' OR trim(name_mr)='' OR trim(name_hi)='')) THEN
            RAISE EXCEPTION 'Active rates need all three names' USING ERRCODE='P1001';
          END IF;
          UPDATE public.tariff_versions SET status='superseded'
            WHERE establishment_id=t AND status='published';
          UPDATE public.tariff_versions SET status='published',published_at=now() WHERE id=d.id;
          INSERT INTO public.tariff_versions(establishment_id,version)
            VALUES(t,d.version+1) RETURNING id INTO next_id;
          INSERT INTO public.tariff_items(establishment_id,version_id,category,code,name_en,name_mr,name_hi,
            description_en,description_mr,description_hi,standard_rate_paise,min_rate_paise,max_rate_paise,is_active)
          SELECT t,next_id,category,code,name_en,name_mr,name_hi,description_en,description_mr,description_hi,
            standard_rate_paise,min_rate_paise,max_rate_paise,is_active FROM public.tariff_items WHERE version_id=d.id;
          RETURN d.version;
        END $$
    """)
    # Keep the original owner-only entry point for seed and billing SQL.
    op.execute("""
        CREATE OR REPLACE FUNCTION clinic.publish(t uuid) RETURNS int
        LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
        DECLARE locked uuid;
        BEGIN
          IF clinic.member(t,true) IS NOT TRUE THEN
            RAISE EXCEPTION 'Owner required' USING ERRCODE='42501';
          END IF;
          locked := clinic.lock_draft(t);
          IF locked IS NULL THEN RAISE EXCEPTION 'Draft changed' USING ERRCODE='40001'; END IF;
          RETURN clinic.publish(t,locked,(SELECT revision FROM public.tariff_versions WHERE id=locked));
        END $$
    """)
    for signature in FUNCTIONS:
        op.execute(f"REVOKE ALL ON FUNCTION {signature} FROM PUBLIC")
        op.execute(f"GRANT EXECUTE ON FUNCTION {signature} TO clinic_runtime")


def downgrade() -> None:
    op.execute("""
        ALTER POLICY tenant_write ON tariff_items
          USING (clinic.member(establishment_id,true))
          WITH CHECK (clinic.member(establishment_id,true))
    """)
    original = Path(__file__).with_name("001_integrity.sql").read_text(encoding="utf-8")
    for statement in original.split("\n-- next\n"):
        if statement.startswith(
            ("CREATE FUNCTION clinic.guard_item(", "CREATE FUNCTION clinic.publish(")
        ):
            op.execute(statement.replace("CREATE FUNCTION", "CREATE OR REPLACE FUNCTION", 1))
    for signature in reversed(FUNCTIONS):
        op.execute(f"DROP FUNCTION {signature}")
    op.drop_column("tariff_versions", "revision")
    op.execute("UPDATE users SET role='staff' WHERE role='clinic_admin'")
    role_constraint("'clinic_owner','staff'")
