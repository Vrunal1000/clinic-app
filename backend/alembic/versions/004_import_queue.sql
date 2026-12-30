CREATE TABLE clinic.tariff_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  establishment_id uuid NOT NULL,
  version_id uuid NOT NULL,
  revision bigint NOT NULL,
  kind text NOT NULL CHECK(kind IN ('import','poster')),
  request_id uuid NOT NULL,
  fingerprint text,
  status text NOT NULL DEFAULT 'queued' CHECK(status IN
    ('queued','running','mapping','review','applied','cancelled','failed','ready')),
  review_revision int NOT NULL DEFAULT 0,
  mapping jsonb, headers jsonb NOT NULL DEFAULT '[]', result jsonb, error text,
  displayed boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  available_at timestamptz NOT NULL DEFAULT now(),
  lease uuid, attempts int NOT NULL DEFAULT 0,
  UNIQUE(establishment_id,kind,request_id),
  UNIQUE(establishment_id,id),
  FOREIGN KEY(establishment_id,version_id) REFERENCES public.tariff_versions(establishment_id,id)
)
-- next
CREATE INDEX tariff_ready ON clinic.tariff_jobs(kind,available_at) WHERE status IN ('queued','running')
-- next
CREATE TABLE clinic.import_rows (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  establishment_id uuid NOT NULL, job_id uuid NOT NULL, position int NOT NULL,
  source jsonb NOT NULL, edit jsonb, approved boolean NOT NULL DEFAULT false,
  selected boolean NOT NULL DEFAULT true,
  UNIQUE(job_id,position),
  FOREIGN KEY(establishment_id,job_id) REFERENCES clinic.tariff_jobs(establishment_id,id) ON DELETE CASCADE
)
-- next
CREATE TABLE clinic.import_usage (
  establishment_id uuid NOT NULL REFERENCES public.establishments(id),
  day date NOT NULL DEFAULT (now() AT TIME ZONE 'Asia/Kolkata')::date,
  hits int NOT NULL DEFAULT 1,
  PRIMARY KEY(establishment_id,day)
)
-- next
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['tariff_jobs','import_rows','import_usage'] LOOP
    EXECUTE format('ALTER TABLE clinic.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE clinic.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY scoped ON clinic.%I FOR ALL TO clinic_runtime
      USING (clinic.tariff_manager(establishment_id)) WITH CHECK (clinic.tariff_manager(establishment_id))',t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE ON clinic.%I TO clinic_runtime',t);
    IF t <> 'import_usage' THEN
      EXECUTE format('CREATE TRIGGER audit AFTER INSERT OR UPDATE ON clinic.%I
        FOR EACH ROW EXECUTE FUNCTION clinic.audit_change()',t);
    END IF;
  END LOOP;
END $$
-- next
CREATE FUNCTION clinic.queue_poster() RETURNS trigger LANGUAGE plpgsql
SECURITY DEFINER SET search_path='' AS $$
BEGIN
  INSERT INTO clinic.tariff_jobs(establishment_id,version_id,revision,kind,request_id)
    VALUES(NEW.establishment_id,NEW.id,NEW.revision,'poster',NEW.id);
  RETURN NULL;
END $$
-- next
CREATE TRIGGER queue_poster AFTER UPDATE OF status ON tariff_versions
  FOR EACH ROW WHEN (NEW.status='published' AND OLD.status='draft')
  EXECUTE FUNCTION clinic.queue_poster()
-- next
INSERT INTO clinic.tariff_jobs(establishment_id,version_id,revision,kind,request_id)
  SELECT establishment_id,id,revision,'poster',id FROM tariff_versions WHERE status='published'
-- next
CREATE FUNCTION clinic.refresh_poster() RETURNS trigger LANGUAGE plpgsql
SECURITY DEFINER SET search_path='' AS $$
BEGIN
  -- Invalidate any in-flight render as well as the previously displayed copy.
  UPDATE clinic.tariff_jobs SET status='queued',result=NULL,displayed=false,attempts=0,
    available_at=now(),lease=NULL,error=NULL WHERE establishment_id=NEW.id AND kind='poster'
    AND version_id IN (SELECT id FROM public.tariff_versions WHERE establishment_id=NEW.id AND status='published');
  RETURN NULL;
END $$
-- next
CREATE TRIGGER refresh_poster AFTER UPDATE OF is_published ON establishments
  FOR EACH ROW WHEN (NEW.is_published IS DISTINCT FROM OLD.is_published)
  EXECUTE FUNCTION clinic.refresh_poster()
-- next
CREATE FUNCTION clinic.claim_job(k text) RETURNS jsonb LANGUAGE plpgsql
SECURITY DEFINER SET search_path='' AS $$
DECLARE j clinic.tariff_jobs; payload jsonb;
BEGIN
  UPDATE clinic.tariff_jobs SET status='failed',error='ATTEMPTS_EXHAUSTED',lease=NULL
    WHERE kind=k AND status='running' AND available_at<=now() AND attempts>=3;
  SELECT * INTO j FROM clinic.tariff_jobs t WHERE t.kind=k AND t.status IN ('queued','running')
    AND t.available_at<=now() AND (k='poster' OR t.created_at>now()-interval '7 days')
    AND EXISTS(SELECT FROM public.establishments WHERE id=t.establishment_id AND is_active)
    ORDER BY t.available_at,t.id LIMIT 1 FOR UPDATE SKIP LOCKED;
  IF NOT FOUND THEN RETURN NULL; END IF;
  UPDATE clinic.tariff_jobs SET status='running',attempts=attempts+1,lease=gen_random_uuid(),
    available_at=now()+interval '6 minutes' WHERE id=j.id RETURNING * INTO j;
  payload:=jsonb_build_object('id',j.id,'tenant',j.establishment_id,'lease',j.lease,'mapping',j.mapping);
  IF k='poster' THEN
    SELECT payload || jsonb_build_object('version',v.version,'published_at',v.published_at,
      'clinic',jsonb_build_object('slug',e.slug,'name_en',e.name_en,'name_mr',e.name_mr,
        'name_hi',e.name_hi,'address',e.address,'phone',e.phone,'is_published',e.is_published),
      'rates',(SELECT jsonb_agg(jsonb_build_object('code',code,'category',category,
        'name_en',name_en,'name_mr',name_mr,'name_hi',name_hi,'standard_rate_paise',standard_rate_paise)
        ORDER BY category,code) FROM public.tariff_items WHERE version_id=v.id AND is_active))
      INTO payload FROM public.tariff_versions v JOIN public.establishments e ON e.id=v.establishment_id
      WHERE v.id=j.version_id AND v.status IN ('published','superseded');
  END IF;
  RETURN payload;
END $$
-- next
CREATE FUNCTION clinic.finish_job(job uuid, token uuid, outcome text, reason text, data jsonb)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE j clinic.tariff_jobs;
BEGIN
  SELECT * INTO j FROM clinic.tariff_jobs WHERE id=job AND lease=token
    AND status='running' AND available_at>now() FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  IF outcome='review' AND j.kind='import' THEN
    IF jsonb_array_length(data) NOT BETWEEN 1 AND 1000 THEN RAISE EXCEPTION 'Invalid row count'; END IF;
    INSERT INTO clinic.import_rows(establishment_id,job_id,position,source)
      SELECT j.establishment_id,job,ordinality,value FROM jsonb_array_elements(data) WITH ORDINALITY;
  ELSIF outcome='retry' THEN
    outcome:=CASE WHEN j.attempts>=3 THEN 'failed' ELSE 'queued' END;
  ELSIF outcome<>'failed' AND NOT (outcome='ready' AND j.kind='poster')
    AND NOT (outcome='mapping' AND j.kind='import') THEN RAISE EXCEPTION 'Invalid outcome';
  END IF;
  UPDATE clinic.tariff_jobs SET status=outcome,lease=NULL,error=reason,
    review_revision=review_revision+1,available_at=now()+interval '30 seconds'*attempts,
    headers=CASE WHEN outcome='mapping' THEN data ELSE '[]'::jsonb END,
    result=CASE WHEN outcome='ready' THEN data END WHERE id=job;
  RETURN true;
END $$
-- next
CREATE FUNCTION clinic.expire_imports() RETURNS void LANGUAGE plpgsql
SECURITY DEFINER SET search_path='' AS $$
BEGIN
  DELETE FROM clinic.tariff_jobs WHERE kind='import' AND created_at<=now()-interval '7 days';
  DELETE FROM clinic.import_usage WHERE day < (now() AT TIME ZONE 'Asia/Kolkata')::date-7;
END $$
-- next
REVOKE ALL ON FUNCTION clinic.queue_poster(),clinic.refresh_poster(),clinic.claim_job(text),
  clinic.finish_job(uuid,uuid,text,text,jsonb),clinic.expire_imports() FROM PUBLIC
-- next
GRANT EXECUTE ON FUNCTION clinic.claim_job(text),
  clinic.finish_job(uuid,uuid,text,text,jsonb),clinic.expire_imports() TO clinic_runtime
