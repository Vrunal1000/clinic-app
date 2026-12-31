-- Metadata only. Issued records and their lines are immutable, except for
-- one decision (estimate) or cancellation (invoice). Pin that state as well.
CREATE TABLE clinic.patient_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  establishment_id uuid NOT NULL REFERENCES public.establishments(id),
  version_id uuid NOT NULL,
  bill_id uuid,
  estimate_id uuid,
  FOREIGN KEY(establishment_id,version_id,bill_id)
    REFERENCES public.bills(establishment_id,version_id,id),
  FOREIGN KEY(establishment_id,version_id,estimate_id)
    REFERENCES public.estimates(establishment_id,version_id,id),
  record_status text NOT NULL,
  CHECK ((bill_id IS NOT NULL AND estimate_id IS NULL AND record_status='finalized')
      OR (estimate_id IS NOT NULL AND bill_id IS NULL AND record_status IN ('issued','consented','declined'))),
  paper text NOT NULL CHECK (paper IN ('a4','thermal')),
  created_at timestamptz NOT NULL DEFAULT now(),
  available_at timestamptz NOT NULL DEFAULT now(),
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','running','ready','failed')),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 3),
  lease uuid,
  artifact uuid,
  CHECK ((status='running') = (lease IS NOT NULL)),
  CHECK ((status='ready') = (artifact IS NOT NULL))
)
-- next
CREATE INDEX patient_print_lookup ON clinic.patient_jobs
  (establishment_id,(coalesce(bill_id,estimate_id)),paper,created_at DESC)
-- next
CREATE INDEX patient_print_pending ON clinic.patient_jobs (available_at,id)
  WHERE status IN ('queued','running')
-- next
CREATE INDEX patient_print_expiry ON clinic.patient_jobs (created_at)
-- next
ALTER TABLE clinic.patient_jobs ENABLE ROW LEVEL SECURITY
-- next
ALTER TABLE clinic.patient_jobs FORCE ROW LEVEL SECURITY
-- next
REVOKE ALL ON clinic.patient_jobs FROM PUBLIC,clinic_runtime
-- next
CREATE POLICY paid_members ON clinic.patient_jobs FOR SELECT TO clinic_runtime
  USING (clinic.billing_allowed(establishment_id))
-- next
GRANT SELECT ON clinic.patient_jobs TO clinic_runtime
-- next
CREATE TRIGGER audit AFTER INSERT OR UPDATE ON clinic.patient_jobs
  FOR EACH ROW EXECUTE FUNCTION clinic.audit_change()
-- next
-- Distinguish a forbidden poster from an unknown document without disclosing
-- another establishment's IDs or exposing the poster source to general staff.
CREATE FUNCTION clinic.own_poster(t uuid, job uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT clinic.member(t) AND EXISTS (
    SELECT FROM clinic.poster_jobs WHERE establishment_id=t AND id=job)
$$
-- next
CREATE FUNCTION clinic.patient_print_current(j clinic.patient_jobs) RETURNS boolean
LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT EXISTS (SELECT FROM public.establishments WHERE id=j.establishment_id
    AND is_active AND subscription_tier IN ('practice','hospital'))
  AND CASE WHEN j.bill_id IS NOT NULL THEN EXISTS (
    SELECT FROM public.bills WHERE establishment_id=j.establishment_id
      AND id=j.bill_id AND status=j.record_status)
    ELSE EXISTS (SELECT FROM public.estimates WHERE establishment_id=j.establishment_id
      AND id=j.estimate_id AND status=j.record_status) END
$$
-- next
CREATE FUNCTION clinic.request_patient_print(t uuid,k text,r uuid,p text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE current_status text; v uuid; printable boolean; result uuid;
BEGIN
  -- Reuse billing's per-clinic transaction lock to coalesce simultaneous
  -- requests, including the first request for a just-finalized invoice.
  PERFORM clinic.billing_lock(t);
  IF k='bill' THEN
    SELECT version_id,status,clinic_snapshot IS NOT NULL AND status='finalized'
      INTO v,current_status,printable FROM public.bills WHERE establishment_id=t AND id=r;
  ELSIF k='estimate' THEN
    SELECT version_id,status,clinic_snapshot IS NOT NULL AND status IN ('issued','consented','declined')
      INTO v,current_status,printable FROM public.estimates WHERE establishment_id=t AND id=r;
  ELSE
    RAISE EXCEPTION 'Unsupported record' USING ERRCODE='23514';
  END IF;
  IF v IS NULL THEN RETURN NULL; END IF;
  IF NOT printable THEN
    RAISE EXCEPTION 'Not printable' USING ERRCODE='23514',CONSTRAINT='DOCUMENT_LOCKED';
  END IF;
  SELECT id INTO result FROM clinic.patient_jobs
    WHERE establishment_id=t AND coalesce(bill_id,estimate_id)=r AND paper=p
      AND record_status=current_status AND created_at>now()-interval '1 hour'
      AND (status<>'failed' OR available_at>now())
    ORDER BY created_at DESC LIMIT 1;
  IF FOUND THEN RETURN result; END IF;
  INSERT INTO clinic.patient_jobs(establishment_id,version_id,bill_id,estimate_id,record_status,paper)
    VALUES(t,v,CASE WHEN k='bill' THEN r END,CASE WHEN k='estimate' THEN r END,current_status,p)
    RETURNING id INTO result;
  RETURN result;
END $$
-- next
CREATE FUNCTION clinic.claim_patient_print() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE j clinic.patient_jobs;
BEGIN
  IF clinic.actor() IS NOT NULL THEN RAISE EXCEPTION 'Worker only' USING ERRCODE='42501'; END IF;
  -- Leave a grace interval for the last five-minute download ticket.
  DELETE FROM clinic.patient_jobs WHERE created_at<=now()-interval '65 minutes';
  UPDATE clinic.patient_jobs SET status='failed',lease=NULL,available_at=now()+interval '90 seconds'
    WHERE status='running' AND available_at<=now() AND attempts=3;
  SELECT * INTO j FROM clinic.patient_jobs q
    WHERE q.status IN ('queued','running') AND q.available_at<=now()
      AND q.created_at>now()-interval '1 hour' AND clinic.patient_print_current(q)
    ORDER BY q.available_at,q.id LIMIT 1 FOR UPDATE SKIP LOCKED;
  IF NOT FOUND THEN RETURN NULL; END IF;
  UPDATE clinic.patient_jobs SET status='running',attempts=attempts+1,lease=gen_random_uuid(),
    available_at=now()+interval '6 minutes' WHERE id=j.id RETURNING * INTO j;
  RETURN jsonb_build_object('id',j.id,'tenant',j.establishment_id,'lease',j.lease,'paper',j.paper,
    'kind',CASE WHEN j.bill_id IS NULL THEN 'estimate' ELSE 'bill' END);
END $$
-- next
-- Get only the immutable source for this worker's unexpired lease. Never put
-- it on the queue or return it to an authenticated API request.
CREATE FUNCTION clinic.load_patient_print(job uuid, token uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT clinic.patient_source(j.establishment_id,
      CASE WHEN j.bill_id IS NULL THEN 'estimate' ELSE 'bill' END,
      coalesce(j.bill_id,j.estimate_id))
    FROM clinic.patient_jobs j WHERE j.id=job AND j.lease=token AND j.status='running'
      AND j.available_at>now() AND clinic.actor() IS NULL AND clinic.patient_print_current(j)
$$
-- next
CREATE FUNCTION clinic.finish_patient_print(job uuid, token uuid, success boolean) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE j clinic.patient_jobs; valid boolean;
BEGIN
  IF clinic.actor() IS NOT NULL THEN RAISE EXCEPTION 'Worker only' USING ERRCODE='42501'; END IF;
  SELECT * INTO j FROM clinic.patient_jobs WHERE id=job AND lease=token
    AND status='running' AND available_at>now() FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  valid:=clinic.patient_print_current(j);
  UPDATE clinic.patient_jobs SET
    status=CASE WHEN NOT valid THEN 'failed' WHEN success THEN 'ready'
                WHEN attempts=3 THEN 'failed' ELSE 'queued' END,
    artifact=CASE WHEN success AND valid THEN token END,
    lease=NULL,available_at=now()+interval '30 seconds'*attempts
    WHERE id=j.id;
  RETURN valid;
END $$
-- next
CREATE FUNCTION clinic.recover_patient_print(job uuid, lost uuid) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
  UPDATE clinic.patient_jobs j SET artifact=NULL,
    status=CASE WHEN attempts>=3 THEN 'failed' ELSE 'queued' END,
    available_at=now()+CASE WHEN attempts>=3 THEN interval '90 seconds' ELSE interval '0' END
  WHERE id=job AND artifact=lost AND status='ready' AND clinic.billing_allowed(establishment_id)
    AND clinic.patient_print_current(j)
$$
-- next
REVOKE ALL ON FUNCTION clinic.own_poster(uuid,uuid),clinic.patient_print_current(clinic.patient_jobs),
  clinic.request_patient_print(uuid,text,uuid,text),clinic.claim_patient_print(),
  clinic.load_patient_print(uuid,uuid),clinic.finish_patient_print(uuid,uuid,boolean),
  clinic.recover_patient_print(uuid,uuid) FROM PUBLIC
-- next
GRANT EXECUTE ON FUNCTION clinic.own_poster(uuid,uuid),clinic.patient_print_current(clinic.patient_jobs),
  clinic.request_patient_print(uuid,text,uuid,text),clinic.recover_patient_print(uuid,uuid)
  TO clinic_runtime
-- next
-- The print worker has no direct table access. Neither a scoped nor an
-- unscoped API database connection can obtain a worker lease or snapshot.
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='clinic_print' AND rolcanlogin
      AND NOT rolsuper AND NOT rolbypassrls AND NOT rolcreaterole AND NOT rolcreatedb) THEN
    RAISE EXCEPTION 'Provision the restricted clinic_print login before migration 010';
  END IF;
  IF pg_has_role('clinic_runtime','clinic_print','MEMBER')
      OR pg_has_role('clinic_print','clinic_runtime','MEMBER')
      OR has_table_privilege('clinic_print','public.bills','SELECT')
      OR has_table_privilege('clinic_print','public.estimates','SELECT') THEN
    RAISE EXCEPTION 'The print login must be separate from API and billing table access';
  END IF;
END $$
-- next
GRANT USAGE ON SCHEMA clinic TO clinic_print
-- next
GRANT EXECUTE ON FUNCTION clinic.claim_patient_print(),clinic.load_patient_print(uuid,uuid),
  clinic.finish_patient_print(uuid,uuid,boolean) TO clinic_print
