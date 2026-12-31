-- A single slot per format bounds the queue even under concurrent requests.
-- Replacing a slot rotates its ID; old URLs and in-flight leases cannot follow it.
CREATE TABLE clinic.poster_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  establishment_id uuid NOT NULL REFERENCES public.establishments(id),
  kind text NOT NULL CHECK (kind IN ('poster_rates','poster_doctors','poster_rights')),
  paper text NOT NULL CHECK (paper IN ('a3','a4')),
  source jsonb NOT NULL,
  qr_config text NOT NULL,
  retired boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','running','ready','failed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  available_at timestamptz NOT NULL DEFAULT now(),
  attempts int NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 3),
  lease uuid,
  artifact uuid,
  CHECK ((status='running') = (lease IS NOT NULL)),
  CHECK ((status='ready') = (artifact IS NOT NULL)),
  CHECK (NOT retired OR status='ready')
)
-- next
CREATE UNIQUE INDEX poster_slot ON clinic.poster_jobs(establishment_id,kind,paper)
  WHERE NOT retired
-- next
CREATE INDEX poster_retired ON clinic.poster_jobs(created_at) WHERE retired
-- next
CREATE INDEX poster_pending ON clinic.poster_jobs(available_at,id)
  WHERE status IN ('queued','running')
-- next
ALTER TABLE clinic.poster_jobs ENABLE ROW LEVEL SECURITY
-- next
ALTER TABLE clinic.poster_jobs FORCE ROW LEVEL SECURITY
-- next
CREATE POLICY poster_read ON clinic.poster_jobs FOR SELECT TO clinic_runtime
  USING (clinic.tariff_manager(establishment_id))
-- next
GRANT SELECT ON clinic.poster_jobs TO clinic_runtime
-- next
CREATE TRIGGER audit AFTER INSERT OR UPDATE ON clinic.poster_jobs
  FOR EACH ROW EXECUTE FUNCTION clinic.audit_change()
-- next
-- One projection for enqueue, worker completion and download. Never include staff
-- metadata, hidden rates or patient information. Limit before aggregation.
CREATE FUNCTION clinic.poster_source(t uuid, k text) RETURNS jsonb
LANGUAGE sql STABLE SET search_path='' SET timezone='UTC' AS $$
  SELECT jsonb_build_object('clinic',jsonb_build_object(
    'slug',e.slug,'name_en',e.name_en,'name_mr',e.name_mr,'name_hi',e.name_hi,
    'address',e.address,'phone',e.phone,'is_published',e.is_published))
  || CASE k
    WHEN 'poster_rights' THEN jsonb_build_object('draft_revision',1)
    WHEN 'poster_doctors' THEN (
      SELECT jsonb_build_object('doctors',jsonb_agg(to_jsonb(d) - 'id' - 'display_order'
        ORDER BY d.display_order,d.full_name,d.id))
      FROM (SELECT id,display_order,full_name,qualifications,specialization,council_name,
                   council_reg_number FROM public.practitioners
            WHERE establishment_id=t AND is_active LIMIT 2001) d
      HAVING count(*) BETWEEN 1 AND 2000)
    WHEN 'poster_rates' THEN (
      SELECT jsonb_build_object('version',v.version,'published_at',v.published_at,
        'rates',jsonb_agg(to_jsonb(i) ORDER BY i.category,i.code))
      FROM public.tariff_versions v CROSS JOIN LATERAL (
        SELECT code,category,name_en,name_mr,name_hi,standard_rate_paise
        FROM public.tariff_items WHERE establishment_id=t AND version_id=v.id
          AND is_active LIMIT 2001
      ) i WHERE v.establishment_id=t AND v.status='published'
      GROUP BY v.id HAVING count(*) BETWEEN 1 AND 2000)
  END
  FROM public.establishments e WHERE e.id=t AND e.is_active
$$
-- next
CREATE FUNCTION clinic.request_document(t uuid, k text, p text, qr text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE payload jsonb; existing clinic.poster_jobs; result uuid;
BEGIN
  IF clinic.tariff_manager(t) IS NOT TRUE THEN
    RAISE EXCEPTION 'Not a poster manager' USING ERRCODE='42501';
  END IF;
  -- Serialize even the first request, when no slot exists to lock.
  PERFORM 1 FROM public.establishments WHERE id=t FOR NO KEY UPDATE;
  payload := clinic.poster_source(t,k);
  IF payload IS NULL THEN RETURN NULL; END IF;
  IF k<>'poster_rates' THEN qr:=''; END IF;
  SELECT * INTO existing FROM clinic.poster_jobs
    WHERE establishment_id=t AND kind=k AND paper=p AND NOT retired FOR UPDATE;
  IF FOUND AND existing.source=payload AND existing.qr_config=qr THEN
    IF existing.created_at>now()-interval '1 day'
       AND (existing.status<>'failed' OR existing.available_at>now()) THEN
      RETURN existing.id;
    END IF;
    -- No new tickets after one day; honor the last five minutes of issued tickets.
    IF existing.status='ready' AND existing.created_at>now()-interval '1 day 5 minutes' THEN
      UPDATE clinic.poster_jobs SET retired=true WHERE id=existing.id;
    END IF;
  END IF;
  DELETE FROM clinic.poster_jobs WHERE id=existing.id AND NOT retired;
  INSERT INTO clinic.poster_jobs(establishment_id,kind,paper,source,qr_config)
    VALUES(t,k,p,payload,qr) RETURNING id INTO result;
  RETURN result;
END $$
-- next
CREATE FUNCTION clinic.claim_document() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE j clinic.poster_jobs;
BEGIN
  DELETE FROM clinic.poster_jobs WHERE retired AND created_at<=now()-interval '1 day 5 minutes';
  UPDATE clinic.poster_jobs SET status='failed',lease=NULL,available_at=now()+interval '90 seconds'
    WHERE status='running' AND available_at<=now() AND attempts>=3;
  SELECT * INTO j FROM clinic.poster_jobs q
    WHERE q.status IN ('queued','running') AND q.available_at<=now()
      AND q.created_at>now()-interval '1 day'
      AND EXISTS(SELECT FROM public.establishments WHERE id=q.establishment_id AND is_active)
    ORDER BY q.available_at,q.id LIMIT 1 FOR UPDATE SKIP LOCKED;
  IF NOT FOUND THEN RETURN NULL; END IF;
  UPDATE clinic.poster_jobs SET status='running',lease=gen_random_uuid(),
    attempts=attempts+1,available_at=now()+interval '6 minutes'
    WHERE id=j.id RETURNING * INTO j;
  RETURN jsonb_build_object('id',j.id,'tenant',j.establishment_id,'lease',j.lease,
    'kind',j.kind,'paper',j.paper,'source',j.source,'qr_config',j.qr_config);
END $$
-- next
CREATE FUNCTION clinic.finish_document(job uuid, token uuid, success boolean) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE j clinic.poster_jobs; stale boolean;
BEGIN
  SELECT * INTO j FROM clinic.poster_jobs WHERE id=job AND lease=token
    AND status='running' AND available_at>now() FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  stale := j.source IS DISTINCT FROM clinic.poster_source(j.establishment_id,j.kind);
  UPDATE clinic.poster_jobs SET
    status=CASE WHEN stale THEN 'failed' WHEN success THEN 'ready'
                WHEN attempts>=3 THEN 'failed' ELSE 'queued' END,
    artifact=CASE WHEN success AND NOT stale THEN token END,
    lease=NULL,available_at=now()+interval '30 seconds'*attempts
    WHERE id=j.id;
  RETURN NOT stale;
END $$
-- next
-- Only a manager of this clinic may request recovery of the exact lost artifact.
CREATE FUNCTION clinic.recover_document(job uuid, lost uuid) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
  UPDATE clinic.poster_jobs SET artifact=NULL,
    status=CASE WHEN attempts>=3 THEN 'failed' ELSE 'queued' END,
    available_at=now()+CASE WHEN attempts>=3 THEN interval '90 seconds' ELSE interval '0' END
  WHERE id=job AND artifact=lost AND status='ready' AND NOT retired
    AND clinic.tariff_manager(establishment_id)
$$
-- next
REVOKE ALL ON FUNCTION clinic.poster_source(uuid,text),clinic.request_document(uuid,text,text,text),
  clinic.recover_document(uuid,uuid),
  clinic.claim_document(),clinic.finish_document(uuid,uuid,boolean) FROM PUBLIC
-- next
GRANT EXECUTE ON FUNCTION clinic.poster_source(uuid,text),clinic.request_document(uuid,text,text,text),
  clinic.recover_document(uuid,uuid),
  clinic.claim_document(),clinic.finish_document(uuid,uuid,boolean) TO clinic_runtime
