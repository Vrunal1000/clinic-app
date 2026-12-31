"""Consent-based appointment requests, clinic inbox and retention."""

from alembic import op

revision = "007_appointments"
down_revision = "006_certificates"

SUBMIT = "clinic.request_appointment(text,text,text,uuid,text,text,text,date,time,boolean)"


def upgrade():
    op.execute("""
        CREATE TABLE public.appointments (
          id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
          establishment_id uuid NOT NULL REFERENCES public.establishments(id),
          request_id uuid NOT NULL,
          created_at timestamptz NOT NULL DEFAULT now(),
          name varchar(100) NOT NULL CHECK(length(trim(name)) > 0),
          mobile varchar(10) NOT NULL CHECK(mobile ~ '^[6-9][0-9]{9}$'),
          request_type varchar NOT NULL CHECK(request_type IN ('appointment','callback')),
          preferred_date date,
          preferred_time time,
          consented_at timestamptz NOT NULL,
          status varchar NOT NULL DEFAULT 'new' CHECK(status IN ('new','contacted','closed')),
          UNIQUE(establishment_id,request_id)
        )
    """)
    op.create_index("ix_appointments_establishment_id", "appointments", ["establishment_id"])
    op.create_index(
        "ix_appointments_inbox", "appointments", ["establishment_id", "created_at", "id"]
    )
    op.create_index("ix_appointments_expiry", "appointments", ["created_at"])
    op.execute("ALTER TABLE public.appointments ENABLE ROW LEVEL SECURITY")
    op.execute("ALTER TABLE public.appointments FORCE ROW LEVEL SECURITY")
    op.execute("REVOKE ALL ON public.appointments FROM PUBLIC,clinic_runtime")
    op.execute("""
        CREATE POLICY inbox ON public.appointments TO clinic_runtime
          USING (clinic.member(establishment_id) AND created_at > now() - interval '180 days')
          WITH CHECK (clinic.member(establishment_id))
    """)
    op.execute("""
        GRANT SELECT, UPDATE(status) ON public.appointments TO clinic_runtime
    """)
    op.execute("""
        CREATE FUNCTION clinic.request_appointment(
          hostname text, root_host text, expected_slug text, retry_key uuid,
          person text, phone text, kind text, preferred_day date, preferred_hour time,
          consent boolean
        ) RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
        DECLARE
          tenant uuid;
          existing public.appointments;
          clinic_count integer;
          phone_count integer;
        BEGIN
          IF consent IS NOT TRUE OR preferred_day < (now() AT TIME ZONE 'Asia/Kolkata')::date
             THEN RETURN 422; END IF;

          -- Serialize retries and both rolling quotas across all application processes.
          -- Recheck the host after acquiring the lock: an alias may have been revoked.
          SELECT id INTO tenant FROM public.establishments
            WHERE slug=expected_slug AND slug=clinic.site(hostname,root_host) FOR UPDATE;
          IF NOT FOUND OR clinic.site(hostname,root_host) IS DISTINCT FROM expected_slug
             THEN RETURN 404; END IF;

          SELECT * INTO existing FROM public.appointments
            WHERE establishment_id=tenant AND request_id=retry_key;
          IF FOUND THEN
            IF (existing.name,existing.mobile,existing.request_type,
                existing.preferred_date,existing.preferred_time) IS DISTINCT FROM
               (person,phone,kind,preferred_day,preferred_hour) THEN RETURN 409; END IF;
            RETURN 204;
          END IF;

          SELECT count(*),count(*) FILTER (WHERE mobile=phone)
            INTO clinic_count,phone_count FROM public.appointments
            WHERE establishment_id=tenant AND created_at > now()-interval '1 hour';
          IF clinic_count >= 60 OR phone_count >= 3 THEN RETURN 429; END IF;

          INSERT INTO public.appointments(establishment_id,request_id,name,mobile,request_type,
            preferred_date,preferred_time,consented_at)
          VALUES (tenant,retry_key,person,phone,kind,preferred_day,preferred_hour,now());
          RETURN 204;
        END $$
    """)
    op.execute("""
        CREATE FUNCTION clinic.audit_appointment() RETURNS trigger
        LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
        BEGIN
          INSERT INTO public.audit_log(establishment_id,actor_id,action,entity,entity_id)
          VALUES (NEW.establishment_id,clinic.actor(),OLD.status || ' -> ' || NEW.status,
                  'appointments',NEW.id);
          RETURN NULL;
        END $$
    """)
    op.execute("""
        CREATE TRIGGER appointment_status AFTER UPDATE OF status ON public.appointments
          FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status)
          EXECUTE FUNCTION clinic.audit_appointment()
    """)
    op.execute("""
        CREATE FUNCTION clinic.expire_appointments() RETURNS void
        LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
        BEGIN
          IF pg_try_advisory_xact_lock(7007,180) THEN
            DELETE FROM public.appointments WHERE created_at <= now()-interval '180 days';
          END IF;
        END $$
    """)
    op.execute(f"""
        REVOKE ALL ON FUNCTION {SUBMIT},clinic.audit_appointment(),clinic.expire_appointments()
          FROM PUBLIC
    """)
    op.execute(f"GRANT EXECUTE ON FUNCTION {SUBMIT},clinic.expire_appointments() TO clinic_runtime")


def downgrade():
    op.execute(f"DROP FUNCTION {SUBMIT}")
    op.execute("DROP FUNCTION clinic.expire_appointments()")
    op.execute("DROP TABLE public.appointments")
    op.execute("DROP FUNCTION clinic.audit_appointment()")
